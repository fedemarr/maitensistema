import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import {
  clientes,
  configuracionConsignacion,
  consignaciones,
  cuentasTesoreria,
  lotes,
  productos,
  rendicionesConsignacion,
} from "@/db/schema";
import {
  importesComprobante,
  renglonNeto,
  round2,
  type ItemPrecio,
} from "@/features/afip/importes";
import { tipoFacturaEsperado } from "@/features/afip/schema";
import type { Tx } from "@/features/finanzas/lib/posting";
import { crearMovimientoEnTx, sumarDias } from "@/features/movimientos/lib/crear";
import { crearDocumento } from "@/features/tesoreria/lib/ledger";

import { rendicionInput, type RendicionInput } from "../schema";

export type ResultadoRendicion =
  | {
      ok: true;
      id: string;
      ventaId: string | null;
      devolucionId: string | null;
      reciboId: string | null;
      total: number;
      auditoria: Record<string, unknown>[];
    }
  | { ok: false; error: string };

/**
 * Rendición de consignación (adenda v1.12 §3, D-85): la visita al cliente en un
 * solo gesto, dentro de UNA transacción:
 *   1. recibo a cuenta por Caja si cobró en la visita (D-57; se imputa solo al
 *      comprobante cuando sale — §4);
 *   2. una venta "Venta desde consignación" con los vendidos, sobre el lote
 *      consignado de cada línea (no FEFO del depósito), con el estado de
 *      facturación elegido (v1.5);
 *   3. una devolución: lo apto vuelve al mismo lote del depósito; lo no apto es
 *      baja (D-88, 5.1.8);
 *   4. las líneas que quedan con pendiente renuevan el plazo; la rendición queda
 *      en Historial (aunque no se haya vendido ni devuelto nada).
 */
export async function rendirEnTx(
  tx: Tx,
  raw: RendicionInput,
  actorId: string,
): Promise<ResultadoRendicion> {
  const parsed = rendicionInput.safeParse(raw);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Datos inválidos." };
  const d = parsed.data;

  const cli = await tx.query.clientes.findFirst({
    where: eq(clientes.id, d.clienteId),
    columns: { id: true, condicionIva: true },
  });
  if (!cli) return { ok: false, error: "El cliente no existe." };

  const ids = d.lineas.map((l) => l.consignacionId);
  if (new Set(ids).size !== ids.length)
    return { ok: false, error: "Hay un renglón repetido." };
  const filas = await tx
    .select({
      id: consignaciones.id,
      clienteId: consignaciones.clienteId,
      productoId: consignaciones.productoId,
      producto: productos.nombre,
      lote: lotes.nombre,
      entregadas: consignaciones.entregadas,
      vendidas: consignaciones.vendidas,
      devueltas: consignaciones.devueltas,
    })
    .from(consignaciones)
    .innerJoin(productos, eq(productos.id, consignaciones.productoId))
    .innerJoin(lotes, eq(lotes.id, consignaciones.loteId))
    .where(inArray(consignaciones.id, ids))
    .for("update", { of: consignaciones });

  const detalle: {
    consignacionId: string;
    productoId: string;
    producto: string;
    lote: string;
    pendienteAntes: number;
    vendido: number;
    devuelto: number;
    apto: boolean;
    precioNeto: number;
    queda: number;
  }[] = [];
  for (const l of d.lineas) {
    const f = filas.find((x) => x.id === l.consignacionId);
    if (!f || f.clienteId !== d.clienteId)
      return { ok: false, error: "Un renglón no es de este cliente." };
    const pend = f.entregadas - f.vendidas - f.devueltas;
    if (l.vendido + l.devuelto > pend)
      return {
        ok: false,
        error: `${f.producto} · ${f.lote}: vendido + devuelto (${l.vendido + l.devuelto}) supera lo pendiente (${pend}).`,
      };
    detalle.push({
      consignacionId: f.id,
      productoId: f.productoId,
      producto: f.producto,
      lote: f.lote,
      pendienteAntes: pend,
      vendido: l.vendido,
      devuelto: l.devuelto,
      apto: l.devuelto > 0 ? l.apto : true,
      precioNeto: l.vendido > 0 ? round2(l.precioNeto) : 0,
      queda: pend - l.vendido - l.devuelto,
    });
  }

  const vendidos = detalle.filter((l) => l.vendido > 0);
  const devueltos = detalle.filter((l) => l.devuelto > 0);

  // Importe de lo vendido según el comprobante que corresponde (sin comprobante: neto).
  const precios: ItemPrecio[] = vendidos.map((l) => ({
    cantidad: l.vendido,
    precioNeto: l.precioNeto,
    precioBruto: round2(l.precioNeto * 1.21),
    ancla: "neto",
  }));
  const total =
    d.comprobante === "sin_comprobante"
      ? round2(precios.reduce((a, p) => a + renglonNeto(p), 0))
      : importesComprobante(tipoFacturaEsperado(cli.condicionIva), precios).total;

  const [cfg] = await tx.select().from(configuracionConsignacion).limit(1);
  const nuevoPlazo = sumarDias(d.fecha, cfg?.plazoDias ?? 30);
  const quedan = detalle.some((l) => l.queda > 0);

  const [rend] = await tx
    .insert(rendicionesConsignacion)
    .values({
      clienteId: d.clienteId,
      fecha: d.fecha,
      usuarioId: actorId,
      cobro: d.cobro,
      comprobante: vendidos.length ? d.comprobante : null,
      nuevoPlazo: quedan ? nuevoPlazo : null,
      unidadesVendidas: vendidos.reduce((a, l) => a + l.vendido, 0),
      unidadesDevueltas: devueltos.reduce((a, l) => a + l.devuelto, 0),
      noAptas: devueltos.filter((l) => !l.apto).reduce((a, l) => a + l.devuelto, 0),
      importeTotal: String(total),
      lineas: JSON.stringify(detalle),
    })
    .returning({ id: rendicionesConsignacion.id });

  const auditoria: Record<string, unknown>[] = [];

  // 1. Cobró en la visita, antes de la factura → recibo a cuenta por Caja.
  let reciboId: string | null = null;
  if (d.cobro === "efectivo" && vendidos.length && total > 0) {
    const caja = await tx.query.cuentasTesoreria.findFirst({
      where: and(eq(cuentasTesoreria.tipo, "CAJA"), eq(cuentasTesoreria.activa, true)),
    });
    if (!caja)
      return { ok: false, error: "No hay una cuenta Caja activa en Tesorería." };
    reciboId = await crearDocumento(
      tx,
      {
        tipo: "recibo",
        terceroId: d.clienteId,
        fecha: d.fecha,
        descripcion: "Cobro en la visita de consignación (a cuenta)",
        imputaciones: [],
        medios: [{ cuentaId: caja.id, importe: total }],
        diferenciaTipo: "abierta",
        comisionIva: false,
        creditoUsado: 0,
        confirmarSaldo: false,
      },
      actorId,
    );
  }

  // 2. Venta desde consignación con todos los vendidos (lote consignado).
  let ventaId: string | null = null;
  if (vendidos.length) {
    const r = await crearMovimientoEnTx(
      tx,
      {
        tipo: "venta_consignacion",
        fecha: d.fecha,
        clienteId: d.clienteId,
        // El efectivo entra por el recibo a cuenta: la venta queda contra Deudores.
        medioPago: d.cobro === "transferencia" ? "transferencia" : "credito",
        loteId: "",
        observaciones: "Rendición de consignación",
        items: vendidos.map((l) => ({
          productoId: l.productoId,
          cantidad: l.vendido,
          precioNeto: l.precioNeto,
          precioAncla: "neto" as const,
          consignacionId: l.consignacionId,
        })),
        comprobante: d.comprobante,
        externa:
          d.comprobante === "externa" && d.externa
            ? {
                ...d.externa,
                puntoVenta: String(d.externa.puntoVenta),
                numero: String(d.externa.numero),
                confirmaTipo: d.externa.confirmaTipo ?? false,
              }
            : undefined,
      },
      actorId,
      { rendicionId: rend.id },
    );
    if (!r.ok) return r;
    ventaId = r.id;
    auditoria.push({ entidad: "movimiento", id: r.id, datos: r.datos });
  }

  // 3. Devolución: apto al mismo lote del depósito; no apto, baja.
  let devolucionId: string | null = null;
  if (devueltos.length) {
    const r = await crearMovimientoEnTx(
      tx,
      {
        tipo: "devolucion_consignacion",
        fecha: d.fecha,
        clienteId: d.clienteId,
        loteId: "",
        observaciones: devueltos.some((l) => !l.apto)
          ? "Rendición de consignación · incluye devolución no apta (baja)"
          : "Rendición de consignación",
        items: devueltos.map((l) => ({
          productoId: l.productoId,
          cantidad: l.devuelto,
          consignacionId: l.consignacionId,
          apto: l.apto,
        })),
      },
      actorId,
      { rendicionId: rend.id },
    );
    if (!r.ok) return r;
    devolucionId = r.id;
    auditoria.push({ entidad: "movimiento", id: r.id, datos: r.datos });
  }

  // 4. Plazo renovado en las líneas que siguen con pendiente (también sin cambios).
  const siguen = detalle.filter((l) => l.queda > 0).map((l) => l.consignacionId);
  if (siguen.length)
    await tx
      .update(consignaciones)
      .set({ rendirAntesDe: nuevoPlazo, updatedAt: sql`now()` })
      .where(inArray(consignaciones.id, siguen));

  await tx
    .update(rendicionesConsignacion)
    .set({
      ventaMovimientoId: ventaId,
      devolucionMovimientoId: devolucionId,
      reciboId,
    })
    .where(eq(rendicionesConsignacion.id, rend.id));

  return {
    ok: true,
    id: rend.id,
    ventaId,
    devolucionId,
    reciboId,
    total,
    auditoria,
  };
}
