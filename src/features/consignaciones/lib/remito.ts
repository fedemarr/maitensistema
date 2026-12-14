import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { consignaciones, lotes, remitos } from "@/db/schema";
import { puntoVentaSistema } from "@/features/afip/lib/estado";
import type { Tx } from "@/features/finanzas/lib/posting";

export type LineaRemito = {
  producto: string;
  sku: string;
  lote: string;
  vencimiento: string | null;
  cantidad: number;
};

/**
 * Remito de una entrega en consignación (adenda v1.12 §7, D-89): numeración
 * correlativa con el punto de venta del sistema; las líneas quedan congeladas
 * (producto, lote, vencimiento) y cada línea de consignación apunta al remito.
 */
export async function crearRemito(
  tx: Tx,
  d: {
    clienteId: string;
    movimientoId: string;
    fecha: string;
    rendirAntesDe: string;
    observaciones: string | null;
    tipo: string;
    actorId: string | null;
    lineas: {
      consignacionId: string;
      productoId: string;
      producto: string;
      sku: string;
      loteId: string;
      cantidad: number;
    }[];
  },
): Promise<string> {
  const pv = puntoVentaSistema();
  // Correlativo sin huecos por concurrencia: la transacción ya tiene el lock de stock.
  await tx.execute(sql`select pg_advisory_xact_lock(72411912)`);
  const [ult] = await tx
    .select({ n: sql<number>`coalesce(max(${remitos.numero}), 0)::int` })
    .from(remitos)
    .where(eq(remitos.puntoVenta, pv));
  const ls = await tx
    .select({ id: lotes.id, nombre: lotes.nombre, vence: lotes.fechaVencimiento })
    .from(lotes)
    .where(inArray(lotes.id, [...new Set(d.lineas.map((l) => l.loteId))]));
  const lineas: LineaRemito[] = d.lineas.map((l) => {
    const lote = ls.find((x) => x.id === l.loteId);
    return {
      producto: l.producto,
      sku: l.sku,
      lote: lote?.nombre ?? "—",
      vencimiento: lote?.vence ?? null,
      cantidad: l.cantidad,
    };
  });
  const [r] = await tx
    .insert(remitos)
    .values({
      puntoVenta: pv,
      numero: Number(ult?.n ?? 0) + 1,
      tipo: d.tipo,
      fecha: d.fecha,
      clienteId: d.clienteId,
      movimientoId: d.movimientoId,
      rendirAntesDe: d.rendirAntesDe,
      observaciones: d.observaciones,
      lineas: JSON.stringify(lineas),
      creadoPor: d.actorId,
    })
    .returning({ id: remitos.id });
  await tx
    .update(consignaciones)
    .set({ remitoId: r.id })
    .where(
      and(
        eq(consignaciones.movimientoOrigenId, d.movimientoId),
        inArray(
          consignaciones.id,
          d.lineas.map((l) => l.consignacionId),
        ),
      ),
    );
  return r.id;
}

export const numeroRemito = (pv: number, numero: number) =>
  `${String(pv).padStart(4, "0")}-${String(numero).padStart(8, "0")}`;
