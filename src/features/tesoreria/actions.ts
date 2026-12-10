"use server";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import {
  comprobantesProveedor,
  rubros,
  ccMovimientos,
  documentosTesoreria,
  movimientosTesoreria,
  tesoreriaImputaciones,
  extractoLineas,
  reglasConciliacion,
  puntosControl,
  planCuentas,
} from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import {
  comprobanteInput,
  documentoInput,
  movimientoDineroInput,
  importesProveedor,
  hoy,
  type ComprobanteInput,
  type DocumentoInput,
  type MovimientoDineroInput,
} from "./schema";
import {
  asiento,
  bloquear,
  crearDocumento,
  crearDinero,
  actualizarCobros,
  revertir,
  saldoCuenta,
  pendientes,
} from "./lib/ledger";
import { cruzar, importarLineas, registrarCargos } from "./lib/conciliacion";
import { leerExtracto, coincidencias } from "./lib/extracto";
async function ejecutar(
  entidad: string,
  fn: (actor: string) => Promise<string>,
) {
  const user = await requireRole(["admin", "ventas"]);
  try {
    const id = await fn(user.id);
    if (entidad === "documento_tesoreria")
      await (await import("./lib/mailer")).enviarDocumento(id);
    await registrarAuditoria({
      actorId: user.id,
      accion: "crear",
      entidad,
      entidadId: id,
    });
    for (const p of [
      "/tesoreria",
      "/facturacion",
      "/clientes",
      "/proveedores",
      "/finanzas",
      "/reportes",
    ])
      revalidatePath(p, "layout");
    return { ok: true as const, id };
  } catch (e) {
    return {
      ok: false as const,
      error:
        e instanceof z.ZodError
          ? e.issues.map((i) => i.message).join(" ")
          : e instanceof Error
            ? e.message
            : "No se pudo completar la operación.",
    };
  }
}
export async function cargarComprobante(input: ComprobanteInput) {
  return ejecutar("comprobante_proveedor", async (actor) => {
    const d = comprobanteInput.parse(input);
    return db.transaction(async (tx) => {
      return (await import("./lib/proveedor")).crearComprobante(tx, d, actor);
    });
  });
}
export async function confirmarDocumento(
  input: DocumentoInput,
  extractoId?: string,
) {
  return ejecutar("documento_tesoreria", (actor) =>
    db.transaction(async (tx) => {
      const id = await crearDocumento(tx, documentoInput.parse(input), actor);
      if (extractoId) {
        const [m] = await tx
          .select()
          .from(movimientosTesoreria)
          .where(eq(movimientosTesoreria.documentoId, id));
        await cruzar(tx, m.id, extractoId);
        await actualizarCobros(tx);
      }
      return id;
    }),
  );
}
export async function registrarDinero(
  input: MovimientoDineroInput,
  extractoId?: string,
) {
  return ejecutar("movimiento_tesoreria", (actor) =>
    db.transaction(async (tx) => {
      const id = await crearDinero(
        tx,
        movimientoDineroInput.parse(input),
        actor,
      );
      if (extractoId) {
        const e = await tx.query.extractoLineas.findFirst({
          where: eq(extractoLineas.id, extractoId),
        });
        if (!e) throw new Error("Línea no encontrada.");
        const medios = await tx
          .select()
          .from(movimientosTesoreria)
          .where(eq(movimientosTesoreria.documentoId, id));
        const m = medios.find(
          (m) =>
            m.cuentaId === e.cuentaId &&
            Math.abs(Number(m.importe) - Number(e.importe)) < 0.005,
        );
        if (!m) throw new Error("El movimiento no coincide con el extracto.");
        await cruzar(tx, m.id, e.id);
      }
      return id;
    }),
  );
}
export async function anularDocumento(
  id: string,
  motivo: string,
  fecha = hoy(),
) {
  return ejecutar("anulacion_tesoreria", (actor) =>
    db.transaction(async (tx) => {
      return (await import("./lib/anulacion")).anularComo(
        tx,
        id,
        motivo,
        fecha,
        actor,
      );
    }),
  );
}
export async function anularComprobanteProveedor(id: string, motivo: string) {
  return ejecutar("anulacion_comprobante", (actor) =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      z.uuid().parse(id);
      z.string().trim().min(5).parse(motivo);
      const c = await tx.query.comprobantesProveedor.findFirst({
        where: eq(comprobantesProveedor.id, id),
      });
      if (!c || c.estado !== "confirmado" || !c.asientoId)
        throw new Error("Comprobante inválido.");
      if (Number(c.pagado) > 0)
        throw new Error("Anulá o reimputá primero las órdenes de pago.");
      await revertir(tx, c.asientoId, hoy(), motivo, actor);
      await tx
        .update(comprobantesProveedor)
        .set({
          estado: "anulado",
          anuladoMotivo: motivo,
          anuladoEn: new Date(),
        })
        .where(eq(comprobantesProveedor.id, id));
      await tx.insert(ccMovimientos).values({
        entidadTipo: "proveedor",
        entidadId: c.proveedorId,
        fecha: hoy(),
        concepto: `Anulación ${c.numero}`,
        debe: c.total,
        haber: "0",
        origen: "ajuste",
        creadoPor: actor,
      });
      return id;
    }),
  );
}
export async function reimputarDocumento(
  id: string,
  imputaciones: DocumentoInput["imputaciones"],
) {
  return ejecutar("reimputacion", (actor) =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      const d = await tx.query.documentosTesoreria.findFirst({
        where: eq(documentosTesoreria.id, z.uuid().parse(id)),
      });
      if (!d || d.estado !== "confirmado")
        throw new Error("Documento inválido.");
      const imp = documentoInput.shape.imputaciones.parse(imputaciones);
      if (
        Math.abs(imp.reduce((a, i) => a + i.importe, 0) - Number(d.imputado)) >
        0.005
      )
        throw new Error(
          "El total reimputado debe conservar el importe original.",
        );
      if (new Set(imp.map((i) => i.id)).size !== imp.length)
        throw new Error("Comprobante duplicado.");
      const anteriores = await tx
        .select()
        .from(tesoreriaImputaciones)
        .where(eq(tesoreriaImputaciones.documentoId, id));
      await tx
        .delete(tesoreriaImputaciones)
        .where(eq(tesoreriaImputaciones.documentoId, id));
      await actualizarCobros(tx);
      const p = await pendientes(tx),
        lista = d.tipo === "recibo" ? p.ventas : p.compras;
      for (const i of imp) {
        const f = lista.find(
          (f) =>
            f.id === i.id && f.terceroId === d.terceroId && f.clase === i.clase,
        );
        if (!f || i.importe > f.pendiente + 0.001)
          throw new Error("Imputación inválida para este tercero.");
        await tx.insert(tesoreriaImputaciones).values({
          documentoId: id,
          facturaId: i.clase === "factura" ? i.id : null,
          movimientoId: i.clase === "movimiento" ? i.id : null,
          comprobanteProveedorId: i.clase === "proveedor" ? i.id : null,
          importe: String(i.importe),
        });
      }
      await actualizarCobros(tx);
      await registrarAuditoria({
        actorId: actor,
        accion: "editar",
        entidad: "reimputacion",
        entidadId: id,
        datos: { antes: anteriores, despues: imp },
      });
      return id;
    }),
  );
}
export async function conciliarSeleccionados(
  sistemaId: string,
  extractoId: string,
  confirmarDiferencia = false,
) {
  return ejecutar("conciliacion", (actor) =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      const m = await tx.query.movimientosTesoreria.findFirst({
          where: eq(movimientosTesoreria.id, z.uuid().parse(sistemaId)),
        }),
        e = await tx.query.extractoLineas.findFirst({
          where: eq(extractoLineas.id, z.uuid().parse(extractoId)),
        });
      if (
        !m ||
        !e ||
        m.cuentaId !== e.cuentaId ||
        m.excluido ||
        m.extractoLineaId ||
        e.movimientoId
      )
        throw new Error("Las filas no se pueden cruzar.");
      const diferencia =
        Math.round((Number(e.importe) - Number(m.importe)) * 100) / 100;
      if (diferencia) {
        if (!confirmarDiferencia)
          throw new Error(
            "Confirmá el registro de la diferencia antes de cruzar.",
          );
        const cuenta = await tx.query.planCuentas.findFirst({
          where: eq(planCuentas.codigo, diferencia > 0 ? "4.2.1" : "5.2.3"),
        });
        if (!cuenta) throw new Error("Falta la cuenta de diferencias.");
        const id = await crearDinero(
          tx,
          {
            tipo: diferencia > 0 ? "otro_ingreso" : "otro_egreso",
            fecha: e.fecha,
            cuentaId: m.cuentaId,
            cuentaContableId: cuenta.id,
            importe: Math.abs(diferencia),
            descripcion: "Diferencia de conciliación · " + e.descripcion,
            confirmarSaldo: true,
          },
          actor,
        );
        await tx
          .update(movimientosTesoreria)
          .set({ extractoLineaId: e.id })
          .where(eq(movimientosTesoreria.documentoId, id));
        await tx
          .update(movimientosTesoreria)
          .set({ extractoLineaId: e.id })
          .where(eq(movimientosTesoreria.id, m.id));
        await tx
          .update(extractoLineas)
          .set({ movimientoId: m.id })
          .where(eq(extractoLineas.id, e.id));
      } else await cruzar(tx, m.id, e.id);
      await actualizarCobros(tx);
      return sistemaId;
    }),
  );
}
export async function cruzarAutomaticamente(cuentaId: string) {
  return ejecutar("conciliacion_automatica", () =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      const sistema = await tx
          .select()
          .from(movimientosTesoreria)
          .where(
            and(
              eq(movimientosTesoreria.cuentaId, cuentaId),
              eq(movimientosTesoreria.excluido, false),
              sql`${movimientosTesoreria.extractoLineaId} is null`,
            ),
          ),
        extracto = await tx
          .select()
          .from(extractoLineas)
          .where(
            and(
              eq(extractoLineas.cuentaId, cuentaId),
              sql`${extractoLineas.movimientoId} is null`,
            ),
          );
      for (const p of coincidencias(sistema, extracto))
        await cruzar(tx, p.sistemaId, p.extractoId);
      await actualizarCobros(tx);
      return cuentaId;
    }),
  );
}
export async function importarExtracto(cuentaId: string, form: FormData) {
  return ejecutar("importacion_extracto", (actor) =>
    db.transaction(async (tx) => {
      const f = form.get("archivo");
      if (!(f instanceof File) || f.size > 10 * 1024 * 1024 || !f.size)
        throw new Error("Adjuntá un XLS, XLSX o CSV de hasta 10 MB.");
      const { lineas } = leerExtracto(
        Buffer.from(await f.arrayBuffer()),
        cuentaId,
      );
      if (!lineas.length)
        throw new Error("El archivo no contiene movimientos válidos.");
      await importarLineas(tx, cuentaId, lineas, actor);
      return cuentaId;
    }),
  );
}
export async function registrarDesdeExtracto(
  id: string,
  cuentaContableId: string,
  guardarRegla: boolean,
) {
  return ejecutar("registro_extracto", (actor) =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      const e = await tx.query.extractoLineas.findFirst({
        where: eq(extractoLineas.id, z.uuid().parse(id)),
      });
      if (!e || e.movimientoId) throw new Error("Línea ya registrada.");
      const cargo = {
        linea: e,
        cuentaContableId: z.uuid().parse(cuentaContableId),
      };
      const cuenta = await tx.query.planCuentas.findFirst({
        where: eq(planCuentas.id, cuentaContableId),
      });
      const pareja =
        cuenta?.codigo === "5.2.1"
          ? await tx
              .select()
              .from(extractoLineas)
              .where(
                and(
                  eq(extractoLineas.cuentaId, e.cuentaId),
                  eq(extractoLineas.fecha, e.fecha),
                  sql`${extractoLineas.movimientoId} is null`,
                  sql`${extractoLineas.codigo} in ('236','758')`,
                ),
              )
          : [];
      const candidatas = pareja.filter((p) =>
        [0.21, 0.105].some(
          (t) =>
            Math.abs(
              Math.round(Number(e.importe) * t * 100) / 100 - Number(p.importe),
            ) < 0.005,
        ),
      );
      const iva = await tx.query.planCuentas.findFirst({
        where: eq(planCuentas.codigo, "1.1.7"),
      });
      const docId = await registrarCargos(
        tx,
        [
          cargo,
          ...(candidatas.length === 1 && iva
            ? [{ linea: candidatas[0], cuentaContableId: iva.id }]
            : []),
        ],
        actor,
      );
      if (guardarRegla)
        await tx.insert(reglasConciliacion).values({
          cuentaId: e.cuentaId,
          codigo: e.codigo || null,
          patron: e.codigo ? null : e.descripcion,
          cuentaContableId,
          automatica: Boolean(e.codigo),
          tope: "50000",
          usos: 1,
          ultimaVez: new Date(),
        });
      return docId;
    }),
  );
}
export async function guardarRegla(input: {
  id?: string;
  codigo?: string;
  patron?: string;
  cuentaContableId: string;
  cuentaId?: string;
  tope: number;
  automatica: boolean;
  activa: boolean;
}) {
  return ejecutar("regla_conciliacion", async () => {
    const d = z
      .object({
        id: z.uuid().optional(),
        codigo: z.string().max(10).optional(),
        patron: z.string().max(150).optional(),
        cuentaContableId: z.uuid(),
        cuentaId: z.uuid().optional(),
        tope: z.number().nonnegative(),
        automatica: z.boolean(),
        activa: z.boolean(),
      })
      .parse(input);
    if (!d.codigo && !d.patron) throw new Error("Indicá código o texto.");
    const { id, ...v } = d;
    const values = {
      ...v,
      cuentaId: v.cuentaId ?? null,
      codigo: v.codigo?.trim() ? v.codigo.trim().padStart(3, "0") : null,
      patron: v.patron?.trim() || null,
      tope: String(v.tope),
    };
    if (id) {
      await db
        .update(reglasConciliacion)
        .set(values)
        .where(eq(reglasConciliacion.id, id));
      return id;
    }
    const [r] = await db.insert(reglasConciliacion).values(values).returning();
    return r.id;
  });
}
export async function marcarPuntoControl(
  cuentaId: string,
  fecha: string,
  saldo: number,
) {
  return ejecutar("punto_control", (actor) =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      z.iso.date().parse(fecha);
      z.number().finite().parse(saldo);
      const [e] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(extractoLineas)
        .where(
          and(
            eq(extractoLineas.cuentaId, cuentaId),
            sql`${extractoLineas.fecha}<=${fecha}`,
            sql`${extractoLineas.movimientoId} is null`,
          ),
        );
      const [s] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(movimientosTesoreria)
        .where(
          and(
            eq(movimientosTesoreria.cuentaId, cuentaId),
            eq(movimientosTesoreria.excluido, false),
            sql`${movimientosTesoreria.fecha}<=${fecha}`,
            sql`${movimientosTesoreria.extractoLineaId} is null`,
          ),
        );
      if (e.n || s.n)
        throw new Error("Quedan filas sin cruzar hasta esa fecha.");
      const referencia = await tx.query.extractoLineas.findFirst({
        where: and(
          eq(extractoLineas.cuentaId, cuentaId),
          sql`${extractoLineas.fecha}<=${fecha}`,
          sql`${extractoLineas.saldo} is not null`,
        ),
        orderBy: (l, { desc }) => [desc(l.fecha)],
      });
      if (!referencia)
        throw new Error(
          "Falta el saldo del extracto a esa fecha. Importalo o registralo en una línea manual.",
        );
      if (Math.abs(Number(referencia.saldo) - saldo) > 0.005)
        throw new Error(
          "El saldo ingresado no coincide con el saldo del extracto importado.",
        );
      const c = await saldoCuenta(tx, cuentaId, fecha);
      if (Math.abs(c.saldo - saldo) > 0.005)
        throw new Error(
          `El saldo del sistema (${c.saldo}) no coincide con el extracto (${saldo}).`,
        );
      const [p] = await tx
        .insert(puntosControl)
        .values({ cuentaId, fecha, saldo: String(saldo), creadoPor: actor })
        .returning();
      await actualizarCobros(tx);
      return p.id;
    }),
  );
}
export async function reabrirPunto(id: string) {
  await requireRole(["admin"]);
  return ejecutar("reapertura", () =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      const p = await tx.query.puntosControl.findFirst({
        where: eq(puntosControl.id, id),
      });
      if (!p) throw new Error("Punto no encontrado.");
      await tx
        .update(puntosControl)
        .set({ estado: "reabierto" })
        .where(
          and(
            eq(puntosControl.cuentaId, p.cuentaId),
            sql`${puntosControl.fecha}>=${p.fecha}`,
          ),
        );
      return id;
    }),
  );
}
export async function asientoManual(input: {
  fecha: string;
  descripcion: string;
  lineas: { cuentaId: string; debe: number; haber: number }[];
}) {
  await requireRole(["admin"]);
  return ejecutar("asiento_manual", (actor) =>
    db.transaction((tx) => {
      const d = z
        .object({
          fecha: z.iso.date(),
          descripcion: z.string().trim().min(5),
          lineas: z
            .array(
              z.object({
                cuentaId: z.uuid(),
                debe: z.number().finite().nonnegative(),
                haber: z.number().finite().nonnegative(),
              }),
            )
            .min(2)
            .max(100),
        })
        .parse(input);
      return asiento(tx, d.fecha, d.descripcion, actor, d.lineas);
    }),
  );
}
export async function prepararPdfProveedor(meta: {
  nombre: string;
  tamano: number;
  tipoMime: string;
}) {
  await requireRole(["admin", "ventas"]);
  if (
    !meta.nombre.toLowerCase().endsWith(".pdf") ||
    meta.tamano > 10 * 1024 * 1024 ||
    meta.tamano <= 0
  )
    return { ok: false as const, error: "Adjuntá un PDF de hasta 10 MB." };
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const path = `${hoy().slice(0, 7)}/${crypto.randomUUID()}.pdf`,
    { data, error } = await createAdminClient()
      .storage.from("comprobantes-proveedor")
      .createSignedUploadUrl(path);
  return error || !data
    ? { ok: false as const, error: "No se pudo preparar la subida del PDF." }
    : { ok: true as const, path, token: data.token };
}
export async function reenviarOrdenPago(id: string) {
  await requireRole(["admin", "ventas"]);
  await (await import("./lib/mailer")).enviarDocumento(z.uuid().parse(id));
  revalidatePath("/tesoreria");
  return { ok: true as const };
}
export async function reemplazarSinComprobante(
  id: string,
  input: ComprobanteInput,
) {
  return ejecutar("reemplazo_sin_comprobante", (actor) =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      const d = comprobanteInput.parse(input),
        viejo = await tx.query.comprobantesProveedor.findFirst({
          where: eq(comprobantesProveedor.id, z.uuid().parse(id)),
        });
      if (
        !viejo ||
        !viejo.sinRespaldoFiscal ||
        viejo.estado !== "confirmado" ||
        d.tipo === "SIN_COMPROBANTE" ||
        d.proveedorId !== viejo.proveedorId ||
        !viejo.asientoId
      )
        throw new Error(
          "Solo se reemplaza un comprobante sin respaldo del mismo proveedor.",
        );
      const importe = importesProveedor(d.tipo, d.importe, d.alicuotaIva);
      if (importe.total < Number(viejo.pagado))
        throw new Error(
          "El nuevo total es menor a lo pagado. Reimputá la orden de pago primero.",
        );
      const r = await tx.query.rubros.findFirst({
        where: eq(rubros.id, d.rubroId),
      });
      if (!r?.cuentaContableId) throw new Error("Rubro inválido.");
      await revertir(
        tx,
        viejo.asientoId,
        hoy(),
        `Reemplazo de ${viejo.numero} por ${d.tipo} ${d.numero}`,
        actor,
      );
      const aid = await asiento(
        tx,
        d.fechaEmision,
        `${d.tipo} ${d.numero} · reemplaza ${viejo.numero}`,
        actor,
        [
          { cuentaId: r.cuentaContableId, debe: importe.neto, haber: 0 },
          ...(importe.iva
            ? [{ codigo: "1.1.7", debe: importe.iva, haber: 0 }]
            : []),
          { codigo: "2.1.1", debe: 0, haber: importe.total },
        ],
        d.periodoDevengado,
      );
      await tx
        .update(comprobantesProveedor)
        .set({
          rubroId: d.rubroId,
          tipo: d.tipo,
          numero: d.numero,
          fechaEmision: d.fechaEmision,
          vencimiento: d.vencimiento,
          periodoDevengado: d.periodoDevengado,
          neto: String(importe.neto),
          iva: String(importe.iva),
          alicuotaIva: String(d.alicuotaIva),
          total: String(importe.total),
          sinRespaldoFiscal: false,
          pdfPath: d.pdfPath,
          asientoId: aid,
        })
        .where(eq(comprobantesProveedor.id, id));
      await tx.insert(ccMovimientos).values({
        entidadTipo: "proveedor",
        entidadId: d.proveedorId,
        fecha: hoy(),
        concepto: `Reemplazo ${viejo.numero} → ${d.numero}`,
        debe: viejo.total,
        haber: String(importe.total),
        origen: "ajuste",
        creadoPor: actor,
      });
      await registrarAuditoria({
        actorId: actor,
        accion: "editar",
        entidad: "comprobante_proveedor",
        entidadId: id,
        datos: { antes: viejo, despues: d },
      });
      await actualizarCobros(tx);
      return id;
    }),
  );
}
export async function cargarLineaExtracto(input: {
  cuentaId: string;
  fecha: string;
  descripcion: string;
  importe: number;
  saldo?: number;
  codigo?: string;
}) {
  return ejecutar("linea_extracto", (actor) =>
    db.transaction(async (tx) => {
      await bloquear(tx);
      const d = z
          .object({
            cuentaId: z.uuid(),
            fecha: z.iso.date(),
            descripcion: z.string().trim().min(3).max(500),
            importe: z
              .number()
              .finite()
              .refine((n) => n !== 0),
            saldo: z.number().finite().optional(),
            codigo: z.string().max(10).optional(),
          })
          .parse(input),
        c = await saldoCuenta(tx, d.cuentaId);
      if (!["BANCO", "TARJETA"].includes(c.tipo))
        throw new Error("Elegí Banco o Tarjeta.");
      void actor;
      const [e] = await tx
        .insert(extractoLineas)
        .values({
          ...d,
          importe: String(d.importe),
          saldo: d.saldo === undefined ? null : String(d.saldo),
          huella: crypto.randomUUID(),
          crudo: JSON.stringify({ manual: true, ...d }),
        })
        .returning();
      return e.id;
    }),
  );
}
export async function devolverSaldoCliente(input: {
  clienteId: string;
  cuentaId: string;
  fecha: string;
  importe: number;
  descripcion: string;
}) {
  return ejecutar("devolucion_cliente", (actor) =>
    db.transaction(async (tx) => {
      return (await import("./lib/devolucion")).devolverComo(tx, input, actor);
    }),
  );
}
