import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { configuracionStock, stockLotes, lotes, productos } from "@/db/schema";
import type { Tx } from "@/features/finanzas/lib/posting";
import { tomarFifo } from "@/lib/stock";
import { hoyStock } from "./schema";

/** Bloqueo compartido con conteos: serializa salidas y confirmaciones. */
export async function bloquearStock(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(72411911)`);
}
export async function tomarFefo(tx: Tx, productoId: string, cantidad: number) {
  await bloquearStock(tx);
  const [cfg] = await tx.select().from(configuracionStock);
  const filas = await tx
    .select({
      loteId: stockLotes.loteId,
      unidades: stockLotes.unidadesEnDeposito,
      vence: lotes.fechaVencimiento,
      fecha: lotes.fecha,
    })
    .from(stockLotes)
    .innerJoin(lotes, eq(lotes.id, stockLotes.loteId))
    .where(eq(stockLotes.productoId, productoId));
  const habilitadas = filas
    .filter((l) => !cfg?.vencidoBloquea || !l.vence || l.vence >= hoyStock())
    .sort(
      (a, b) =>
        (a.vence ?? "9999").localeCompare(b.vence ?? "9999") ||
        a.fecha.localeCompare(b.fecha) ||
        a.loteId.localeCompare(b.loteId),
    );
  const toma = tomarFifo(habilitadas, cantidad);
  if (toma.faltante)
    throw Error(
      "Stock disponible insuficiente: los lotes vencidos están excluidos de la salida.",
    );
  return toma;
}
export async function restarStock(
  tx: Tx,
  productoId: string,
  loteId: string,
  cantidad: number,
) {
  const result = await tx
    .update(stockLotes)
    .set({
      unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito}-${cantidad}`,
    })
    .where(
      and(
        eq(stockLotes.productoId, productoId),
        eq(stockLotes.loteId, loteId),
        sql`${stockLotes.unidadesEnDeposito}>=${cantidad}`,
      ),
    )
    .returning();
  if (!result.length)
    throw Error("Cambió el stock disponible. Actualizá y volvé a intentar.");
}
export async function bloquearProducto(tx: Tx, productoId: string) {
  await tx
    .select({ id: productos.id })
    .from(productos)
    .where(eq(productos.id, productoId))
    .for("update");
}
