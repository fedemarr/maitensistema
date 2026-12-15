import "server-only";

import { and, asc, desc, eq, inArray, isNotNull, ne, notInArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { db } from "@/db";
import {
  ccMovimientos,
  clienteAuditoria,
  clientes,
  consignaciones,
  facturas,
  lotes,
  movimientoItemLotes,
  movimientoItems,
  movimientos,
  perfiles,
  productos,
  prospectos,
} from "@/db/schema";
import { historialCc } from "@/features/cc/queries";
import { datosIncompletos } from "@/features/seguimiento/schema";

import { analizarCc, hoyArg, plazoEfectivo, sumarDias, type MovCc } from "./lib/vencimientos";
import { nombreCliente } from "./schema";

const TIPOS_VENTA = ["venta", "venta_consignacion"] as const;
/** Ventas que no cuentan como ingreso: anuladas o revertidas con NC total. */
const ESTADOS_SIN_INGRESO = ["anulado", "con_nc_total"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Nombre a mostrar en SQL (D-26): fantasía o razón social. */
export const nombreClienteSql = sql<string>`coalesce(nullif(trim(${clientes.nombreFantasia}), ''), ${clientes.razonSocial})`;

export type ClienteListItem = {
  id: string;
  nombre: string;
  razonSocial: string;
  nombreFantasia: string | null;
  tipo: string;
  docTipo: string;
  docNumero: string | null;
  condicionIva: string;
  mailContacto: string | null;
  mailFacturacion: string | null;
  telefono: string | null;
  contactoNombre: string | null;
  condicionPago: string;
  plazoDias: number | null;
  activo: boolean;
  ultimaCompra: string | null;
  unidades12m: number;
  ingresos12m: number;
  enConsignacion: number;
  saldoCc: number;
  vencidoCc: number;
  /** Adenda v1.13 (D-102): vino del seguimiento sin documento (o RI sin domicilio). */
  incompleto: boolean;
};

/** Tabla general (§4). "12 m" = últimos 12 meses hasta hoy. */
export async function listClientes(): Promise<ClienteListItem[]> {
  const desde = sumarDias(hoyArg(), -365);

  const [base, ventas, consig, cc, deProspecto] = await Promise.all([
    db.query.clientes.findMany({ orderBy: (c) => [asc(c.razonSocial)] }),
    db
      .select({
        clienteId: movimientos.clienteId,
        ult: sql<string | null>`max(${movimientos.fecha})`,
        u12: sql<number>`coalesce(sum(${movimientoItems.cantidad}) filter (where ${movimientos.fecha} >= ${desde}), 0)`,
        i12: sql<number>`coalesce(sum(${movimientoItems.ingresoNeto}) filter (where ${movimientos.fecha} >= ${desde}), 0)`,
      })
      .from(movimientoItems)
      .innerJoin(movimientos, eq(movimientoItems.movimientoId, movimientos.id))
      .where(
        and(
          inArray(movimientos.tipo, TIPOS_VENTA),
          notInArray(movimientos.estado, ESTADOS_SIN_INGRESO),
        ),
      )
      .groupBy(movimientos.clienteId),
    db
      .select({
        clienteId: consignaciones.clienteId,
        pend: sql<number>`coalesce(sum(${consignaciones.entregadas} - ${consignaciones.vendidas} - ${consignaciones.devueltas}), 0)`,
      })
      .from(consignaciones)
      .groupBy(consignaciones.clienteId),
    db
      .select({
        id: ccMovimientos.id,
        entidadId: ccMovimientos.entidadId,
        fecha: ccMovimientos.fecha,
        debe: ccMovimientos.debe,
        haber: ccMovimientos.haber,
      })
      .from(ccMovimientos)
      .where(eq(ccMovimientos.entidadTipo, "cliente")),
    db
      .select({ clienteId: prospectos.clienteId })
      .from(prospectos)
      .where(isNotNull(prospectos.clienteId)),
  ]);
  const vinoDeProspecto = new Set(deProspecto.map((p) => p.clienteId));

  const ventaMap = new Map(ventas.map((v) => [v.clienteId, v]));
  const consigMap = new Map(consig.map((c) => [c.clienteId, Number(c.pend)]));
  const ccMap = new Map<string, MovCc[]>();
  for (const m of cc) {
    const l = ccMap.get(m.entidadId) ?? [];
    l.push({ id: m.id, fecha: m.fecha, debe: Number(m.debe), haber: Number(m.haber) });
    ccMap.set(m.entidadId, l);
  }

  return base.map((c) => {
    const v = ventaMap.get(c.id);
    const { saldo, vencido } = analizarCc(ccMap.get(c.id) ?? [], plazoEfectivo(c));
    return {
      id: c.id,
      nombre: nombreCliente(c),
      razonSocial: c.razonSocial,
      nombreFantasia: c.nombreFantasia,
      tipo: c.tipo,
      docTipo: c.docTipo,
      docNumero: c.docNumero,
      condicionIva: c.condicionIva,
      mailContacto: c.mailContacto,
      mailFacturacion: c.mailFacturacion,
      telefono: c.telefono,
      contactoNombre: c.contactoNombre,
      condicionPago: c.condicionPago,
      plazoDias: c.plazoDias,
      activo: c.activo,
      ultimaCompra: v?.ult ?? null,
      unidades12m: Number(v?.u12 ?? 0),
      ingresos12m: Number(v?.i12 ?? 0),
      enConsignacion: Math.max(0, consigMap.get(c.id) ?? 0),
      saldoCc: saldo,
      vencidoCc: vencido,
      incompleto: vinoDeProspecto.has(c.id) && datosIncompletos(c),
    };
  });
}

export type Cliente = NonNullable<Awaited<ReturnType<typeof getCliente>>>;

export async function getCliente(id: string) {
  if (!UUID.test(id)) return undefined;
  return db.query.clientes.findFirst({ where: eq(clientes.id, id) });
}

/** Otro cliente con el mismo documento (§2.2: se avisa y se ofrece abrirlo). */
export async function clienteConDoc(
  docTipo: string,
  docNumero: string,
  exceptId?: string,
): Promise<{ id: string; nombre: string } | null> {
  const [row] = await db
    .select({ id: clientes.id, nombre: nombreClienteSql })
    .from(clientes)
    .where(
      and(
        eq(clientes.docTipo, docTipo),
        eq(clientes.docNumero, docNumero),
        exceptId ? ne(clientes.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  return row ?? null;
}

const creadorP = alias(perfiles, "creador_p");
const modifP = alias(perfiles, "modif_p");

/** Ficha (§3): KPIs, cuenta corriente con vencimientos, movimientos, comprobantes, auditoría. */
export async function fichaCliente(id: string) {
  const desde = sumarDias(hoyArg(), -365);

  const [cliente, cons, movs, ccRows, comprobantes, auditoria] = await Promise.all([
    db
      .select({ c: clientes, creadoPor: creadorP.nombre, modificadoPor: modifP.nombre })
      .from(clientes)
      .leftJoin(creadorP, eq(creadorP.id, clientes.creadoPor))
      .leftJoin(modifP, eq(modifP.id, clientes.modificadoPor))
      .where(eq(clientes.id, id))
      .then((r) => r[0]),
    db.query.consignaciones.findMany({
      where: eq(consignaciones.clienteId, id),
      with: {
        producto: { columns: { nombre: true } },
        lote: { columns: { nombre: true } },
      },
      orderBy: (c) => [desc(c.fecha)],
    }),
    db
      .select({
        movimientoId: movimientos.id,
        fecha: movimientos.fecha,
        tipo: movimientos.tipo,
        estado: movimientos.estado,
        producto: productos.nombre,
        lote: lotes.nombre,
        cantidad: movimientoItems.cantidad,
        ingresoNeto: movimientoItems.ingresoNeto,
        medioPago: movimientos.medioPago,
        itemId: movimientoItems.id,
        comprobante: sql<string | null>`(
          select f.tipo_comprobante || ' ' || lpad(f.punto_venta::text, 5, '0') || '-' || lpad(f.numero::text, 8, '0')
          from ${facturas} f
          where f.movimiento_id = ${movimientos.id} and f.tipo_comprobante in ('A', 'B', 'C')
          order by f.created_at desc limit 1
        )`,
      })
      .from(movimientoItems)
      .innerJoin(movimientos, eq(movimientoItems.movimientoId, movimientos.id))
      .innerJoin(productos, eq(movimientoItems.productoId, productos.id))
      .leftJoin(movimientoItemLotes, eq(movimientoItemLotes.itemId, movimientoItems.id))
      .leftJoin(lotes, eq(movimientoItemLotes.loteId, lotes.id))
      .where(eq(movimientos.clienteId, id))
      .orderBy(desc(movimientos.fecha)),
    historialCc("cliente", id),
    db
      .select({
        id: facturas.id,
        movimientoId: facturas.movimientoId,
        fecha: facturas.createdAt,
        tipoComprobante: facturas.tipoComprobante,
        puntoVenta: facturas.puntoVenta,
        numero: facturas.numero,
        cae: facturas.cae,
        origen: facturas.origen,
        importeTotal: facturas.importeTotal,
        enviada: facturas.enviada,
        enviadaEn: facturas.enviadaEn,
        enviadoA: facturas.enviadoA,
        envioError: facturas.envioError,
      })
      .from(facturas)
      .innerJoin(movimientos, eq(facturas.movimientoId, movimientos.id))
      .where(eq(movimientos.clienteId, id))
      .orderBy(desc(facturas.createdAt)),
    db
      .select({
        id: clienteAuditoria.id,
        campo: clienteAuditoria.campo,
        valorAnterior: clienteAuditoria.valorAnterior,
        valorNuevo: clienteAuditoria.valorNuevo,
        fecha: clienteAuditoria.createdAt,
        usuario: perfiles.nombre,
      })
      .from(clienteAuditoria)
      .leftJoin(perfiles, eq(perfiles.id, clienteAuditoria.usuarioId))
      .where(eq(clienteAuditoria.clienteId, id))
      .orderBy(desc(clienteAuditoria.createdAt))
      .limit(200),
  ]);
  if (!cliente) return null;
  const c = cliente.c;

  const plazo = plazoEfectivo(c);
  const analisis = analizarCc(
    ccRows.map((r) => ({ id: r.id, fecha: r.fecha, debe: Number(r.debe), haber: Number(r.haber) })),
    plazo,
  );

  const stats = {
    unidades: 0,
    unidades12m: 0,
    ingresos: 0,
    ingresos12m: 0,
    movimientos: new Set(movs.map((m) => m.movimientoId)).size,
    ultimoMov: movs[0]?.fecha ?? null,
    enConsignacion: cons.reduce((a, x) => a + Math.max(0, x.entregadas - x.vendidas - x.devueltas), 0),
    saldoCc: analisis.saldo,
    vencidoCc: analisis.vencido,
  };
  for (const m of movs) {
    if ((m.tipo === "venta" || m.tipo === "venta_consignacion") && !ESTADOS_SIN_INGRESO.includes(m.estado)) {
      const u = Math.abs(m.cantidad);
      const ing = Number(m.ingresoNeto);
      stats.unidades += u;
      stats.ingresos += ing;
      if (m.fecha >= desde) {
        stats.unidades12m += u;
        stats.ingresos12m += ing;
      }
    }
  }

  return {
    cliente: c,
    creadoPor: cliente.creadoPor,
    modificadoPor: cliente.modificadoPor,
    consignaciones: cons.map((x) => ({
      id: x.id,
      fecha: x.fecha,
      vence: x.rendirAntesDe,
      producto: x.producto.nombre,
      lote: x.lote.nombre,
      entregadas: x.entregadas,
      vendidas: x.vendidas,
      devueltas: x.devueltas,
      pendientes: x.entregadas - x.vendidas - x.devueltas,
    })),
    movimientos: movs,
    cc: ccRows.map((r) => {
      const cargo = analisis.cargos.get(r.id);
      return { ...r, vence: cargo?.vence ?? null, vencido: cargo?.vencido ?? false };
    }),
    comprobantes: comprobantes.map((f) => ({
      ...f,
      importeTotal: Number(f.importeTotal),
      numeroFmt: `${String(f.puntoVenta).padStart(5, "0")}-${String(f.numero).padStart(8, "0")}`,
    })),
    auditoria,
    stats,
  };
}
