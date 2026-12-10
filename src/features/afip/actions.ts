"use server";

import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { facturas, movimientoItemLotes, movimientoItems, movimientos, stockLotes, consignaciones } from "@/db/schema";
import { generarAsientoNotaCredito } from "@/features/finanzas/lib/posting";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";
import { round2 } from "@/lib/stock";
import { createAdminClient } from "@/lib/supabase/admin";
import { condicionVenta, discriminaIva, precioUnitario, renglonBruto, renglonNeto } from "./importes";
import { clienteDeMovimiento, fijarEstado, guardarExterna, puntoVentaSistema, reasentarVenta, validarExterna } from "./lib/estado";
import { enviarFacturaPorMail } from "./lib/mailer";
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
import { CBTE_TIPO, feCaeSolicitar, feCompUltimoAutorizado, feDummy } from "./lib/wsfe";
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
    return { ok: false, error: e instanceof Error ? e.message : "Fallo desconocido." };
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
  const docTipo = digitos.length === 11 ? 80 : digitos.length >= 7 && digitos.length <= 8 ? 96 : 99;
  const docNro = docTipo === 99 ? "0" : digitos;
  const condicionIvaReceptorId = mapConditionIva(mov.clienteCondicionIva);

  const advertencias: string[] = [];
  if (esRI && docTipo !== 80) {
    advertencias.push("El cliente es Responsable Inscripto pero no tiene un CUIT válido (11 dígitos) — no se puede emitir Factura A.");
  }
  if (!mov.clienteEmail) {
    advertencias.push("El cliente no tiene email cargado — la factura no se va a poder enviar sola.");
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
  items: { producto: string; cantidad: number; precioUnit: number; subtotal: number }[];
  condicionVenta: string;
  importeNeto: number;
  importeIva: number;
  importeTotal: number;
  advertencias: string[];
  puedeEmitir: boolean;
};

/** Bloqueo previo al Facturar (adenda v1.5 §3.2) — `clienteId` habilita "Ir al cliente". */
export type BloqueoFactura = { error: string; titulo?: string; clienteId?: string };

/** Controles comunes de preview y emisión: estado, vigencia, cliente y datos fiscales. */
async function controlesPrevios(mov: MovimientoParaFacturar): Promise<BloqueoFactura | null> {
  const movRow = await db.query.movimientos.findFirst({ where: eq(movimientos.id, mov.movimientoId) });
  if (movRow && movRow.estado !== "vigente") {
    return { error: `Este movimiento está ${movRow.estado === "anulado" ? "anulado" : "con nota de crédito total"}.` };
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
      error: 'La venta no tiene cliente. Editá el movimiento y asigná uno (o "Consumidor final").',
    };
  }
  if (mov.clienteCondicionIva === "responsable_inscripto" && !mov.clienteDomicilio) {
    return {
      titulo: "Faltan datos fiscales",
      error: `${mov.clienteNombre ?? "El cliente"} es Responsable Inscripto y la Factura A necesita el domicilio fiscal. Completalo en Clientes (el botón "Traer del padrón" lo hace en un paso) y volvé a facturar.`,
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
  const docLabel = c.docTipo === 80 ? "CUIT" : c.docTipo === 96 ? "DNI" : "sin identificar";

  return {
    movimientoId,
    tipoComprobante: c.tipoComprobante,
    puntoVenta,
    proximoNumero,
    clienteNombre: mov.clienteNombre,
    clienteDoc: c.docTipo === 99 ? "Consumidor final sin identificar" : `${docLabel} ${c.docNro}`,
    clienteCondicionIva: mov.clienteCondicionIva,
    clienteEmail: mov.clienteEmail,
    items: mov.items.map((i) => ({
      producto: i.producto,
      cantidad: i.cantidad,
      precioUnit: precioUnitario(i, discriminaIva(c.tipoComprobante)),
      subtotal: discriminaIva(c.tipoComprobante) ? renglonNeto(i) : renglonBruto(i),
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
export async function facturarMovimiento(movimientoId: string): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);
  return facturarMovimientoComo(movimientoId, user.id);
}

/**
 * Núcleo de la emisión, sin chequeo de rol — lo usa `facturarMovimiento`
 * (Server Action, con usuario logueado). Tienda Nube ya no factura sola
 * (adenda v1.5 §7): sus ventas entran pendientes.
 */
async function facturarMovimientoComo(
  movimientoId: string,
  actorId: string | null,
): Promise<ActionResult> {
  const mov = await movimientoParaFacturar(movimientoId);
  if (!mov) return { ok: false, error: "Este movimiento no es una venta facturable." };

  const bloqueo = await controlesPrevios(mov);
  if (bloqueo) return { ok: false, error: bloqueo.error };

  const c = calcularComprobante(mov);
  if (c.tipoComprobante === "A" && c.docTipo !== 80) {
    return { ok: false, error: "Para Factura A el cliente necesita un CUIT válido (11 dígitos)." };
  }

  const puntoVenta = Number(process.env.AFIP_PUNTO_VENTA ?? "0");
  if (!puntoVenta) return { ok: false, error: "Falta configurar AFIP_PUNTO_VENTA." };

  let numero: number;
  try {
    numero = (await feCompUltimoAutorizado(puntoVenta, c.cbteTipo)) + 1;
  } catch (e) {
    return { ok: false, error: `No se pudo consultar el último comprobante en AFIP: ${msg(e)}` };
  }

  const resultado = await feCaeSolicitar(
    puntoVenta,
    c.cbteTipo,
    numero,
    new Date().toISOString().slice(0, 10),
    {
      docTipo: c.docTipo,
      docNro: c.docNro,
      condicionIvaReceptorId: c.condicionIvaReceptorId,
      importeNeto: mov.importeNeto,
      importeIva: mov.importeIva,
      importeTotal: mov.importeTotal,
    },
  ).catch((e) => ({ ok: false as const, motivo: msg(e) }));

  if (!resultado.ok) {
    return { ok: false, error: resultado.motivo ?? "AFIP rechazó el comprobante." };
  }

  // D-25: congelar los datos del cliente tal cual estaban al momento de facturar.
  const snapshot = JSON.stringify({
    nombre: mov.clienteNombre,
    doc: c.docNro,
    condicionIva: mov.clienteCondicionIva,
    domicilio: mov.clienteDomicilio,
  });

  const [row] = await db.transaction(async (tx) => {
    await tx.update(movimientos).set({ clienteSnapshot: snapshot }).where(eq(movimientos.id, movimientoId));
    await fijarEstado(tx, movimientoId, "sistema", actorId);
    const [fact] = await tx
      .insert(facturas)
      .values({
        movimientoId,
        puntoVenta,
        tipoComprobante: c.tipoComprobante,
        codigoComprobante: c.cbteTipo,
        numero: resultado.numero!,
        cae: resultado.cae!,
        caeVencimiento: resultado.caeVencimiento!,
        docTipo: c.docTipo,
        docNro: c.docNro,
        importeNeto: String(mov.importeNeto),
        importeIva: String(mov.importeIva),
        importeTotal: String(mov.importeTotal),
        emitidoPor: actorId,
        condicionVenta: condicionVenta(mov.medioPago),
      })
      .returning({ id: facturas.id });
    // El asiento toma los importes exactos informados a ARCA (adenda v1.7).
    await reasentarVenta(tx, movimientoId, actorId);
    return [fact];
  });

  await registrarAuditoria({
    actorId,
    accion: "crear",
    entidad: "factura",
    entidadId: row.id,
    datos: { movimientoId, tipoComprobante: c.tipoComprobante, numero: resultado.numero, cae: resultado.cae, puntoVenta },
  });
  await registrarAuditoria({
    actorId,
    accion: "editar",
    entidad: "movimiento",
    entidadId: movimientoId,
    datos: { campo: "estado_facturacion", de: "pendiente", a: "sistema", comprobante: numeroComprobante(c.tipoComprobante, puntoVenta, resultado.numero!) },
  });

  const envio = await enviarFacturaPorMail(row.id);

  revalidatePath("/movimientos");
  revalidatePath(`/movimientos/${movimientoId}`);
  revalidatePath("/");

  return {
    ok: true,
    id: row.id,
    cae: resultado.cae!,
    numero: resultado.numero!,
    tipoComprobante: c.tipoComprobante,
    enviada: envio.ok,
    envioError: envio.ok ? undefined : envio.error,
  };
}

/** Reintenta el envío por mail de un comprobante ya emitido (no pide CAE de nuevo). */
export async function reenviarFactura(
  facturaId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireRole(["admin", "ventas"]);
  const res = await enviarFacturaPorMail(facturaId);
  revalidatePath("/movimientos");
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? "No se pudo enviar." };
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

  const importe = input.modalidad === "total" ? saldo : round2(input.importe ?? 0);
  if (importe <= 0) return { error: "El importe tiene que ser mayor a 0." };
  if (importe > saldo + 0.01) {
    return { error: `El importe no puede superar el saldo de la factura ($${saldo.toFixed(2)}).` };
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
  const user = await requireRole(
    input.modalidad === "parcial" ? ["admin"] : ["admin", "ventas"],
  );

  const factura = await facturaDeMovimiento(movimientoId);
  if (!factura) return { ok: false, error: "Este movimiento no tiene factura emitida." };
  if (!factura.cae) return { ok: false, error: "Esta factura es externa (emitida en ARCA por fuera): la nota de crédito también se hace en ARCA." };

  const saldo = await saldoFactura(factura.id);
  const importe = input.modalidad === "total" ? saldo : round2(input.importe ?? 0);
  if (importe <= 0) return { ok: false, error: "El importe tiene que ser mayor a 0." };
  if (importe > saldo + 0.01) {
    return { ok: false, error: `El importe no puede superar el saldo de la factura ($${saldo.toFixed(2)}).` };
  }
  if (!input.motivo.trim()) return { ok: false, error: "Indicá el motivo de la nota de crédito." };

  const movRow = await db.query.movimientos.findFirst({ where: eq(movimientos.id, movimientoId) });
  if (!movRow) return { ok: false, error: "No encontré el movimiento." };

  const facturaFull = await db.query.facturas.findFirst({ where: eq(facturas.id, factura.id) });
  if (!facturaFull) return { ok: false, error: "No encontré la factura." };

  const snapshot = movRow.clienteSnapshot ? safeParse(movRow.clienteSnapshot) : null;
  const condicionIvaReceptorId = mapConditionIva((snapshot?.condicionIva as string) ?? null);
  const tipoComprobante = facturaFull.tipoComprobante === "A" ? "NCA" : "NCB";
  const cbteTipo = facturaFull.tipoComprobante === "A" ? CBTE_TIPO.ncA : CBTE_TIPO.ncB;

  const importeNeto = round2(importe / 1.21);
  const importeIva = round2(importe - importeNeto);

  const puntoVenta = Number(process.env.AFIP_PUNTO_VENTA ?? "0");
  if (!puntoVenta) return { ok: false, error: "Falta configurar AFIP_PUNTO_VENTA." };

  let numero: number;
  try {
    numero = (await feCompUltimoAutorizado(puntoVenta, cbteTipo)) + 1;
  } catch (e) {
    return { ok: false, error: `No se pudo consultar el último comprobante en AFIP: ${msg(e)}` };
  }

  const resultado = await feCaeSolicitar(
    puntoVenta,
    cbteTipo,
    numero,
    new Date().toISOString().slice(0, 10),
    {
      docTipo: facturaFull.docTipo,
      docNro: facturaFull.docNro,
      condicionIvaReceptorId,
      importeNeto,
      importeIva,
      importeTotal: importe,
      cbteAsoc: { tipo: facturaFull.codigoComprobante, ptoVta: facturaFull.puntoVenta, nro: facturaFull.numero },
    },
  ).catch((e) => ({ ok: false as const, motivo: msg(e) }));

  if (!resultado.ok) {
    return { ok: false, error: resultado.motivo ?? "AFIP rechazó la nota de crédito." };
  }

  // Devolución física (solo NC total): vuelve el stock a los lotes de origen,
  // o reversa la consignación si el movimiento no tocaba depósito.
  let costoDevuelto = 0;
  const esTotal = input.modalidad === "total";
  const esConsignacion = movRow.tipo === "venta_consignacion";

  const [row] = await db.transaction(async (tx) => {
    if (esTotal && input.devolucionFisica) {
      const items = await tx
        .select({ id: movimientoItems.id, productoId: movimientoItems.productoId, costo: movimientoItems.costo, consignacionId: movimientoItems.consignacionId })
        .from(movimientoItems)
        .where(eq(movimientoItems.movimientoId, movimientoId));

      for (const it of items) {
        costoDevuelto += Number(it.costo);
        if (esConsignacion && it.consignacionId) {
          const lotes = await tx
            .select({ loteId: movimientoItemLotes.loteId, cantidad: movimientoItemLotes.cantidad })
            .from(movimientoItemLotes)
            .where(eq(movimientoItemLotes.itemId, it.id));
          const total = lotes.reduce((a, l) => a + l.cantidad, 0);
          await tx
            .update(consignaciones)
            .set({ vendidas: sql`${consignaciones.vendidas} - ${total}` })
            .where(eq(consignaciones.id, it.consignacionId));
        } else {
          const lotes = await tx
            .select({ loteId: movimientoItemLotes.loteId, cantidad: movimientoItemLotes.cantidad })
            .from(movimientoItemLotes)
            .where(eq(movimientoItemLotes.itemId, it.id));
          for (const l of lotes) {
            await tx
              .update(stockLotes)
              .set({ unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} + ${l.cantidad}` })
              .where(and(eq(stockLotes.productoId, it.productoId), eq(stockLotes.loteId, l.loteId)));
          }
        }
      }
    }

    if (esTotal) {
      await tx.update(movimientos).set({ estado: "con_nc_total" }).where(eq(movimientos.id, movimientoId));
    }

    const [nc] = await tx
      .insert(facturas)
      .values({
        movimientoId,
        puntoVenta,
        tipoComprobante,
        codigoComprobante: cbteTipo,
        numero: resultado.numero!,
        cae: resultado.cae!,
        caeVencimiento: resultado.caeVencimiento!,
        docTipo: facturaFull.docTipo,
        docNro: facturaFull.docNro,
        importeNeto: String(importeNeto),
        importeIva: String(importeIva),
        importeTotal: String(importe),
        comprobanteAsociadoId: facturaFull.id,
        motivo: input.motivo.trim(),
        emitidoPor: user.id,
      })
      .returning({ id: facturas.id });

    await generarAsientoNotaCredito(tx, {
      movimientoId,
      fecha: new Date().toISOString().slice(0, 10),
      importeNeto,
      importeIva,
      importeTotal: importe,
      medioPago: movRow.medioPago,
      esConsignacion,
      costoDevuelto: round2(costoDevuelto),
      creadorId: user.id,
      descripcion: `${tipoComprobante} ${movimientoId.slice(0, 8)} · ${input.motivo.trim()}`,
    });

    return [nc];
  });

  await registrarAuditoria({
    actorId: user.id,
    accion: "crear",
    entidad: "factura",
    entidadId: row.id,
    datos: { movimientoId, tipoComprobante, numero: resultado.numero, cae: resultado.cae, importe, motivo: input.motivo },
  });

  const envio = await enviarFacturaPorMail(row.id);

  revalidatePath("/movimientos");
  revalidatePath(`/movimientos/${movimientoId}`);
  revalidatePath("/finanzas");
  revalidatePath("/");

  return {
    ok: true,
    id: row.id,
    cae: resultado.cae!,
    numero: resultado.numero!,
    tipoComprobante,
    enviada: envio.ok,
    envioError: envio.ok ? undefined : envio.error,
  };
}

/* ─────────────── Estado de facturación y facturas externas (adenda v1.5) ─────────────── */

export type EstadoResult = { ok: true } | { ok: false; error: string; errores?: string[]; aviso?: string | null };

const pdfPathValido = (p: string) => /^\d{4}-\d{2}\/[0-9a-f-]{36}\.pdf$/.test(p);

/** URL firmada para subir el PDF de una factura externa directo del navegador (máx. 10 MB). */
export async function prepararPdfExterna(meta: {
  nombre: string;
  tamano: number;
  tipoMime?: string | null;
}): Promise<{ ok: true; path: string; token: string } | { ok: false; error: string }> {
  await requireRole(["admin", "ventas"]);
  const err = validarPdf(meta);
  if (err) return { ok: false, error: err };
  const path = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}.pdf`;
  const { data, error } = await createAdminClient().storage.from(BUCKET_FACTURAS).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: `No se pudo preparar la subida: ${error?.message ?? "sin datos"}` };
  return { ok: true, path, token: data.token };
}

/** Verifica que el PDF quedó de verdad en el bucket (no confía en la ruta que manda el cliente). */
export async function pdfSubido(path: string | null | undefined): Promise<boolean> {
  if (!path || !pdfPathValido(path)) return false;
  const [carpeta, archivo] = path.split("/");
  const { data } = await createAdminClient().storage.from(BUCKET_FACTURAS).list(carpeta, { search: archivo, limit: 1 });
  return Boolean(data?.some((o) => o.name === archivo));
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
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;

  const mov = await estadoActual(movimientoId);
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if (mov.estado !== "vigente") return { ok: false, error: "El movimiento no está vigente." };
  const de = mov.estadoFacturacion as EstadoFacturacion | null;
  const corrigiendo = de === "externa";
  if (!corrigiendo && !transicionValida(de, "externa")) {
    return {
      ok: false,
      error: de === "sistema" ? "Ya tiene factura del sistema: cargar otra saldría doble." : "Esta venta no admite factura externa.",
    };
  }
  const pdfPath = input.pdfPath ? ((await pdfSubido(input.pdfPath)) ? input.pdfPath : null) : undefined;
  if (input.pdfPath && !pdfPath) return { ok: false, error: "No se encontró el PDF subido. Probá adjuntarlo de nuevo." };

  const anterior = corrigiendo
    ? await db.query.facturas.findFirst({
        where: and(eq(facturas.movimientoId, movimientoId), eq(facturas.origen, "externa")),
        columns: { tipoComprobante: true, puntoVenta: true, numero: true, fechaEmision: true },
      })
    : null;

  try {
    const res = await db.transaction(async (tx) => {
      const cli = await clienteDeMovimiento(tx, movimientoId);
      const v = await validarExterna(tx, movimientoId, d, cli);
      if (v.errores.length) return { ok: false as const, error: v.errores[0], errores: v.errores, aviso: v.aviso };
      await guardarExterna(tx, movimientoId, d, user.id, pdfPath);
      if (!corrigiendo) await fijarEstado(tx, movimientoId, "externa", user.id);
      await reasentarVenta(tx, movimientoId, user.id);
      return { ok: true as const };
    });
    if (!res.ok) return res;
  } catch (e) {
    if (String(e).includes("facturas_comprobante_unico")) {
      return { ok: false, error: `La ${numeroComprobante(d.tipoComprobante, d.puntoVenta, d.numero)} ya está cargada en otra venta.` };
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
          antes: anterior ? numeroComprobante(anterior.tipoComprobante, anterior.puntoVenta, anterior.numero) : null,
          despues: nuevo,
          fechaAntes: anterior?.fechaEmision ?? null,
          fechaDespues: d.fechaEmision,
        }
      : { campo: "estado_facturacion", de, a: "externa", comprobante: nuevo, fechaEmision: d.fechaEmision, pdf: Boolean(pdfPath) },
  });
  revalidarEstado(movimientoId);
  return { ok: true };
}

/** Cambio de estado sin comprobante de por medio: Sin comprobante ⇄ Pendiente (D-34). */
async function cambiarEstado(movimientoId: string, a: "sin_comprobante" | "pendiente"): Promise<EstadoResult> {
  const user = await requireRole(["admin", "ventas"]);
  const mov = await estadoActual(movimientoId);
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if (mov.estado !== "vigente") return { ok: false, error: "El movimiento no está vigente." };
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
export async function marcarSinComprobante(movimientoId: string): Promise<EstadoResult> {
  z.uuid().parse(movimientoId);
  return cambiarEstado(movimientoId, "sin_comprobante");
}

/** "Volver a pendiente": reaparece el botón Facturar. */
export async function volverAPendiente(movimientoId: string): Promise<EstadoResult> {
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

function safeParse(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : "Fallo desconocido.";
}
