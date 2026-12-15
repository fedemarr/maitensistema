"use server";

import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { facturas, movimientos } from "@/db/schema";

import { clienteIncompleto } from "@/features/seguimiento/queries";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";
import { round2 } from "@/lib/stock";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  condicionVenta,
  discriminaIva,
  precioUnitario,
  renglonBruto,
  renglonNeto,
} from "./importes";
import {
  clienteDeMovimiento,
  fijarEstado,
  guardarExterna,
  puntoVentaSistema,
  reasentarVenta,
  validarExterna,
} from "./lib/estado";
import { enviarFacturaPorMail } from "./lib/mailer";
import { pdfEnBucket } from "./lib/pdf-subido";
import {
  BUCKET_FACTURAS,
  ESTADO_FACTURACION_LABEL,
  facturaExternaInput,
  numeroComprobante,
  transicionValida,
  validarPdf,
  type EstadoFacturacion,
  type FacturaExternaInput,
} from "./schema";
import { CBTE_TIPO, feCompUltimoAutorizado, feDummy } from "./lib/wsfe";
import {
  facturaDeMovimiento,
  movimientoParaFacturar,
  saldoFactura,
  type MovimientoParaFacturar,
} from "./queries";

export type ActionResult =
  | {
      ok: true;
      id: string;
      cae: string;
      numero: number;
      tipoComprobante: string;
      enviada: boolean;
      envioError?: string;
    }
  | { ok: false; error: string };

/** Chequeo de conectividad (no emite nada) — para el panel de Integraciones. */
export async function probarConexionAfip(): Promise<
  { ok: true; detalle: string } | { ok: false; error: string }
> {
  await requireRole(["admin"]);
  try {
    const r = await feDummy();
    const detalle = `App: ${r.appServer} · Db: ${r.dbServer} · Auth: ${r.authServer}`;
    if (r.appServer !== "OK" || r.dbServer !== "OK" || r.authServer !== "OK") {
      return { ok: false, error: `AFIP responde con problemas — ${detalle}` };
    }
    return { ok: true, detalle };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Fallo desconocido.",
    };
  }
}

type Comprobante = {
  tipoComprobante: "A" | "B";
  cbteTipo: number;
  docTipo: number;
  docNro: string;
  condicionIvaReceptorId: number;
  advertencias: string[];
};

/** Deriva tipo de comprobante / doc del receptor a partir de los datos del
 * cliente. Lo usan tanto la previsualización (9.1) como la emisión real. */
function calcularComprobante(mov: MovimientoParaFacturar): Comprobante {
  const esRI = mov.clienteCondicionIva === "responsable_inscripto";
  const digitos = (mov.clienteCuit ?? "").replace(/\D/g, "");
  const docTipo =
    digitos.length === 11
      ? 80
      : digitos.length >= 7 && digitos.length <= 8
        ? 96
        : 99;
  const docNro = docTipo === 99 ? "0" : digitos;
  const condicionIvaReceptorId = mapConditionIva(mov.clienteCondicionIva);

  const advertencias: string[] = [];
  if (esRI && docTipo !== 80) {
    advertencias.push(
      "El cliente es Responsable Inscripto pero no tiene un CUIT válido (11 dígitos) — no se puede emitir Factura A.",
    );
  }
  if (!mov.clienteEmail) {
    advertencias.push(
      "El cliente no tiene email cargado — la factura no se va a poder enviar sola.",
    );
  }

  return {
    tipoComprobante: esRI ? "A" : "B",
    cbteTipo: esRI ? CBTE_TIPO.facturaA : CBTE_TIPO.facturaB,
    docTipo,
    docNro,
    condicionIvaReceptorId,
    advertencias,
  };
}

export type PrevisualizacionFactura = {
  movimientoId: string;
  tipoComprobante: string;
  puntoVenta: number;
  /** Número que va a tomar (último autorizado + 1); null si AFIP no respondió. */
  proximoNumero: number | null;
  clienteNombre: string | null;
  clienteDoc: string;
  clienteCondicionIva: string | null;
  clienteEmail: string | null;
  /** Renglones como van a salir: B/C con IVA incluido, A en neto (adenda v1.7 §3). */
  items: {
    producto: string;
    cantidad: number;
    precioUnit: number;
    subtotal: number;
  }[];
  condicionVenta: string;
  importeNeto: number;
  importeIva: number;
  importeTotal: number;
  advertencias: string[];
  puedeEmitir: boolean;
};

/** Bloqueo previo al Facturar (adenda v1.5 §3.2) — `clienteId` habilita "Ir al cliente". */
export type BloqueoFactura = {
  error: string;
  titulo?: string;
  clienteId?: string;
};

/** Controles comunes de preview y emisión: estado, vigencia, cliente y datos fiscales. */
async function controlesPrevios(
  mov: MovimientoParaFacturar,
): Promise<BloqueoFactura | null> {
  const movRow = await db.query.movimientos.findFirst({
    where: eq(movimientos.id, mov.movimientoId),
  });
  if (movRow && movRow.estado !== "vigente") {
    return {
      error: `Este movimiento está ${movRow.estado === "anulado" ? "anulado" : "con nota de crédito total"}.`,
    };
  }
  const yaFacturado = await facturaDeMovimiento(mov.movimientoId);
  if (yaFacturado) {
    return {
      error: `Ya tiene comprobante: ${numeroComprobante(yaFacturado.tipoComprobante, yaFacturado.puntoVenta, yaFacturado.numero)}. Facturar de nuevo saldría doble.`,
    };
  }
  const estado = movRow?.estadoFacturacion as EstadoFacturacion | null;
  if (estado && estado !== "pendiente") {
    return {
      error: `La venta está "${ESTADO_FACTURACION_LABEL[estado]}". Para facturarla desde el sistema, primero volvela a pendiente.`,
    };
  }
  if (!mov.clienteId) {
    return {
      titulo: "No se puede facturar",
      error:
        'La venta no tiene cliente. Editá el movimiento y asigná uno (o "Consumidor final").',
    };
  }
  if (
    mov.clienteCondicionIva === "responsable_inscripto" &&
    !mov.clienteDomicilio
  ) {
    return {
      titulo: "Faltan datos fiscales",
      error: `${mov.clienteNombre ?? "El cliente"} es Responsable Inscripto y la Factura A necesita el domicilio fiscal. Completalo en Clientes (el botón "Traer del padrón" lo hace en un paso) y volvé a facturar.`,
      clienteId: mov.clienteId,
    };
  }
  // Adenda v1.13 (D-102): un cliente que vino del seguimiento sin documento
  // queda "Datos incompletos": la venta se carga, la factura espera.
  if (await clienteIncompleto(mov.clienteId)) {
    return {
      titulo: "Faltan datos fiscales",
      error: `${mov.clienteNombre ?? "El cliente"} tiene "Datos incompletos": falta el CUIT/DNI (o el domicilio fiscal de un Responsable Inscripto). Completalo en Clientes y volvé a facturar.`,
      clienteId: mov.clienteId,
    };
  }
  return null;
}

/** Qué se va a emitir, sin pedir el CAE — para la confirmación de §9.1 / v1.5 §3.2. */
export async function previsualizarFactura(
  movimientoId: string,
): Promise<PrevisualizacionFactura | BloqueoFactura> {
  await requireRole(["admin", "ventas"]);

  const mov = await movimientoParaFacturar(movimientoId);
  if (!mov) return { error: "Este movimiento no es una venta facturable." };

  const bloqueo = await controlesPrevios(mov);
  if (bloqueo) return bloqueo;

  const c = calcularComprobante(mov);
  const puntoVenta = puntoVentaSistema();
  let proximoNumero: number | null = null;
  try {
    proximoNumero = (await feCompUltimoAutorizado(puntoVenta, c.cbteTipo)) + 1;
  } catch {
    // Informativo: si AFIP no responde, la emisión lo vuelve a pedir.
  }
  const docLabel =
    c.docTipo === 80 ? "CUIT" : c.docTipo === 96 ? "DNI" : "sin identificar";

  return {
    movimientoId,
    tipoComprobante: c.tipoComprobante,
    puntoVenta,
    proximoNumero,
    clienteNombre: mov.clienteNombre,
    clienteDoc:
      c.docTipo === 99
        ? "Consumidor final sin identificar"
        : `${docLabel} ${c.docNro}`,
    clienteCondicionIva: mov.clienteCondicionIva,
    clienteEmail: mov.clienteEmail,
    items: mov.items.map((i) => ({
      producto: i.producto,
      cantidad: i.cantidad,
      precioUnit: precioUnitario(i, discriminaIva(c.tipoComprobante)),
      subtotal: discriminaIva(c.tipoComprobante)
        ? renglonNeto(i)
        : renglonBruto(i),
    })),
    condicionVenta: condicionVenta(mov.medioPago),
    importeNeto: mov.importeNeto,
    importeIva: mov.importeIva,
    importeTotal: mov.importeTotal,
    advertencias: c.advertencias,
    puedeEmitir: !c.advertencias.some((a) => a.includes("no se puede emitir")),
  };
}

/**
 * Emite la Factura A/B (AFIP/ARCA) de una venta ya cargada. Pide el CAE de
 * verdad — es una acción real e irreversible (si algo sale mal después de
 * emitido, se corrige con una Nota de Crédito, no se puede deshacer).
 */
export async function facturarMovimiento(
  movimientoId: string,
): Promise<ActionResult> {
  await requireRole(["admin", "ventas"]);
  const m = await movimientoParaFacturar(movimientoId);
  if (!m || !m.clienteId)
    return { ok: false, error: "La venta necesita cliente e ítems." };
  const r = await (
    await import("@/features/facturacion/actions")
  ).emitirComprobante({
    solicitudId: randomUUID(),
    tipo: "factura",
    clienteId: m.clienteId,
    fecha: new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
    }).format(new Date()),
    condicionVenta: condicionVenta(m.medioPago) as
      "Contado" | "Transferencia bancaria" | "Cuenta corriente" | "Otra",
    movimientoId,
    facturaRefId: null,
    items: m.items.map((i) => ({ ...i, descripcion: i.producto })),
    observaciones: "",
    motivo: "",
    alcance: "total",
    vuelveStock: false,
  });
  if (!r.ok) return r;
  const f = await db.query.facturas.findFirst({ where: eq(facturas.id, r.id) });
  return {
    ok: true,
    id: r.id,
    cae: f!.cae!,
    numero: f!.numero,
    tipoComprobante: f!.tipoComprobante,
    enviada: f!.enviada,
  };
}

/** Reintenta el envío por mail de un comprobante ya emitido (no pide CAE de nuevo). */
export async function reenviarFactura(
  facturaId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireRole(["admin", "ventas"]);
  const res = await enviarFacturaPorMail(facturaId);
  revalidatePath("/movimientos");
  return res.ok
    ? { ok: true }
    : { ok: false, error: res.error ?? "No se pudo enviar." };
}

/* ───────────────────────── Notas de crédito (adenda v1.3 §3) ───────────────────────── */

export type InputNotaCredito = {
  modalidad: "total" | "parcial";
  /** Requerido si modalidad === "parcial". Tope: saldo de la factura. */
  importe?: number;
  motivo: string;
  /** Solo aplica a "total": si hay devolución física, vuelve el stock. */
  devolucionFisica: boolean;
};

export type PrevisualizacionNc = {
  facturaId: string;
  tipoComprobante: string;
  saldo: number;
  importe: number;
  importeNeto: number;
  importeIva: number;
};

/** Qué se va a emitir si se confirma la NC — para la confirmación de §9.1. */
export async function previsualizarNotaCredito(
  movimientoId: string,
  input: Pick<InputNotaCredito, "modalidad" | "importe">,
): Promise<PrevisualizacionNc | { error: string }> {
  await requireRole(["admin", "ventas"]);
  const factura = await facturaDeMovimiento(movimientoId);
  if (!factura) return { error: "Este movimiento no tiene factura emitida." };

  const saldo = await saldoFactura(factura.id);
  if (saldo <= 0) return { error: "Esta factura ya está totalmente notada." };

  const importe =
    input.modalidad === "total" ? saldo : round2(input.importe ?? 0);
  if (importe <= 0) return { error: "El importe tiene que ser mayor a 0." };
  if (importe > saldo + 0.01) {
    return {
      error: `El importe no puede superar el saldo de la factura ($${saldo.toFixed(2)}).`,
    };
  }

  const importeNeto = round2(importe / 1.21);
  const importeIva = round2(importe - importeNeto);

  return {
    facturaId: factura.id,
    tipoComprobante: factura.tipoComprobante === "A" ? "NCA" : "NCB",
    saldo,
    importe,
    importeNeto,
    importeIva,
  };
}

/** Emite la nota de crédito (A o B) contra la factura del movimiento. */
export async function emitirNotaCredito(
  movimientoId: string,
  input: InputNotaCredito,
): Promise<ActionResult> {
  await requireRole(["admin", "ventas"]);
  const m = await movimientoParaFacturar(movimientoId),
    f = await facturaDeMovimiento(movimientoId);
  if (!m?.clienteId || !f)
    return { ok: false, error: "No hay factura válida para esta venta." };
  const importe = input.importe ?? 0;
  const items =
    input.modalidad === "total"
      ? m.items.map((i) => ({ ...i, descripcion: i.producto }))
      : [
          {
            productoId: null,
            descripcion: input.motivo,
            cantidad: 1,
            precioNeto: round2(importe / 1.21),
            precioBruto: importe,
            ancla: "bruto" as const,
          },
        ];
  const r = await (
    await import("@/features/facturacion/actions")
  ).emitirComprobante({
    solicitudId: randomUUID(),
    tipo: "nc",
    clienteId: m.clienteId,
    fecha: new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/Buenos_Aires",
    }).format(new Date()),
    condicionVenta: "Cuenta corriente",
    movimientoId: null,
    facturaRefId: f.id,
    items,
    observaciones: "",
    motivo: input.motivo,
    alcance: input.modalidad === "total" ? "total" : "importe",
    vuelveStock: input.devolucionFisica,
  });
  if (!r.ok) return r;
  const nc = await db.query.facturas.findFirst({
    where: eq(facturas.id, r.id),
  });
  return {
    ok: true,
    id: r.id,
    cae: nc!.cae!,
    numero: nc!.numero,
    tipoComprobante: nc!.tipoComprobante,
    enviada: nc!.enviada,
  };
}

/* ─────────────── Estado de facturación y facturas externas (adenda v1.5) ─────────────── */

export type EstadoResult =
  | { ok: true }
  | { ok: false; error: string; errores?: string[]; aviso?: string | null };

/** URL firmada para subir el PDF de una factura externa directo del navegador (máx. 10 MB). */
export async function prepararPdfExterna(meta: {
  nombre: string;
  tamano: number;
  tipoMime?: string | null;
}): Promise<
  { ok: true; path: string; token: string } | { ok: false; error: string }
> {
  await requireRole(["admin", "ventas"]);
  const err = validarPdf(meta);
  if (err) return { ok: false, error: err };
  const path = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}.pdf`;
  const { data, error } = await createAdminClient()
    .storage.from(BUCKET_FACTURAS)
    .createSignedUploadUrl(path);
  if (error || !data)
    return {
      ok: false,
      error: `No se pudo preparar la subida: ${error?.message ?? "sin datos"}`,
    };
  return { ok: true, path, token: data.token };
}

/** Verifica que el PDF quedó de verdad en el bucket (no confía en la ruta que manda el cliente). */
export async function pdfSubido(
  path: string | null | undefined,
): Promise<boolean> {
  await requireRole(["admin", "ventas"]);
  return pdfEnBucket(path);
}

async function estadoActual(movimientoId: string) {
  const mov = await db.query.movimientos.findFirst({
    where: eq(movimientos.id, movimientoId),
    columns: { tipo: true, estado: true, estadoFacturacion: true },
  });
  return mov ?? null;
}

function revalidarEstado(movimientoId: string) {
  revalidatePath("/movimientos");
  revalidatePath(`/movimientos/${movimientoId}`);
  revalidatePath("/finanzas");
  revalidatePath("/");
}

/**
 * "Ya está facturada en ARCA" (§3.3): desde Pendiente o Sin comprobante pasa a
 * Facturada afuera; si ya era externa, corrige el número (error de tipeo).
 */
export async function registrarFacturaExterna(
  movimientoId: string,
  input: FacturaExternaInput & { pdfPath?: string | null },
): Promise<EstadoResult> {
  const user = await requireRole(["admin", "ventas"]);
  const parsed = facturaExternaInput.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Datos inválidos.",
    };
  const d = parsed.data;

  const mov = await estadoActual(movimientoId);
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if (mov.estado !== "vigente")
    return { ok: false, error: "El movimiento no está vigente." };
  const de = mov.estadoFacturacion as EstadoFacturacion | null;
  const corrigiendo = de === "externa";
  if (!corrigiendo && !transicionValida(de, "externa")) {
    return {
      ok: false,
      error:
        de === "sistema"
          ? "Ya tiene factura del sistema: cargar otra saldría doble."
          : "Esta venta no admite factura externa.",
    };
  }
  const pdfPath = input.pdfPath
    ? (await pdfSubido(input.pdfPath))
      ? input.pdfPath
      : null
    : undefined;
  if (input.pdfPath && !pdfPath)
    return {
      ok: false,
      error: "No se encontró el PDF subido. Probá adjuntarlo de nuevo.",
    };

  const anterior = corrigiendo
    ? await db.query.facturas.findFirst({
        where: and(
          eq(facturas.movimientoId, movimientoId),
          eq(facturas.origen, "externa"),
        ),
        columns: {
          tipoComprobante: true,
          puntoVenta: true,
          numero: true,
          fechaEmision: true,
        },
      })
    : null;

  try {
    const res = await db.transaction(async (tx) => {
      const cli = await clienteDeMovimiento(tx, movimientoId);
      const v = await validarExterna(tx, movimientoId, d, cli);
      if (v.errores.length)
        return {
          ok: false as const,
          error: v.errores[0],
          errores: v.errores,
          aviso: v.aviso,
        };
      await guardarExterna(tx, movimientoId, d, user.id, pdfPath);
      if (!corrigiendo) await fijarEstado(tx, movimientoId, "externa", user.id);
      await reasentarVenta(tx, movimientoId, user.id);
      return { ok: true as const };
    });
    if (!res.ok) return res;
  } catch (e) {
    if (String(e).includes("facturas_comprobante_unico")) {
      return {
        ok: false,
        error: `La ${numeroComprobante(d.tipoComprobante, d.puntoVenta, d.numero)} ya está cargada en otra venta.`,
      };
    }
    throw e;
  }

  const nuevo = numeroComprobante(d.tipoComprobante, d.puntoVenta, d.numero);
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "movimiento",
    entidadId: movimientoId,
    datos: corrigiendo
      ? {
          campo: "factura_externa",
          antes: anterior
            ? numeroComprobante(
                anterior.tipoComprobante,
                anterior.puntoVenta,
                anterior.numero,
              )
            : null,
          despues: nuevo,
          fechaAntes: anterior?.fechaEmision ?? null,
          fechaDespues: d.fechaEmision,
        }
      : {
          campo: "estado_facturacion",
          de,
          a: "externa",
          comprobante: nuevo,
          fechaEmision: d.fechaEmision,
          pdf: Boolean(pdfPath),
        },
  });
  revalidarEstado(movimientoId);
  return { ok: true };
}

/** Cambio de estado sin comprobante de por medio: Sin comprobante ⇄ Pendiente (D-34). */
async function cambiarEstado(
  movimientoId: string,
  a: "sin_comprobante" | "pendiente",
): Promise<EstadoResult> {
  const user = await requireRole(["admin", "ventas"]);
  const mov = await estadoActual(movimientoId);
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if (mov.estado !== "vigente")
    return { ok: false, error: "El movimiento no está vigente." };
  const de = mov.estadoFacturacion as EstadoFacturacion | null;
  if (!transicionValida(de, a)) {
    const motivo =
      de === "externa"
        ? "Ya tiene una factura externa: no puede quedar sin comprobante."
        : de === "sistema"
          ? "Ya tiene factura del sistema: solo se corrige con nota de crédito."
          : `No se puede pasar de "${de ? ESTADO_FACTURACION_LABEL[de] : "—"}" a "${ESTADO_FACTURACION_LABEL[a]}".`;
    return { ok: false, error: motivo };
  }
  await db.transaction(async (tx) => {
    await fijarEstado(tx, movimientoId, a, user.id);
    await reasentarVenta(tx, movimientoId, user.id);
  });
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "movimiento",
    entidadId: movimientoId,
    datos: { campo: "estado_facturacion", de, a },
  });
  revalidarEstado(movimientoId);
  return { ok: true };
}

/** "No lleva comprobante" (§3.4): sigue sumando en Reportes; en Finanzas sin IVA débito. */
export async function marcarSinComprobante(
  movimientoId: string,
): Promise<EstadoResult> {
  z.uuid().parse(movimientoId);
  return cambiarEstado(movimientoId, "sin_comprobante");
}

/** "Volver a pendiente": reaparece el botón Facturar. */
export async function volverAPendiente(
  movimientoId: string,
): Promise<EstadoResult> {
  z.uuid().parse(movimientoId);
  return cambiarEstado(movimientoId, "pendiente");
}

function mapConditionIva(c: string | null): number {
  switch (c) {
    case "responsable_inscripto":
      return 1;
    case "exento":
      return 4;
    case "monotributo":
      return 6;
    default:
      return 5; // Consumidor Final
  }
}
