import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  lotes,
  movimientos,
  movimientoItems,
  movimientoItemLotes,
  productos,
  ordenesProduccion,
} from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ producto?: string }>;
}) {
  await requireUser();
  const { id } = await params,
    { producto } = await searchParams;
  if (
    !z.uuid().safeParse(id).success ||
    (producto && !z.uuid().safeParse(producto).success)
  )
    notFound();
  const [lote] = await db.select().from(lotes).where(eq(lotes.id, id));
  if (!lote) notFound();
  const [ordenes, rows] = await Promise.all([
    db.select().from(ordenesProduccion).where(eq(ordenesProduccion.loteId, id)),
    db
      .select({
        m: movimientos,
        p: productos.nombre,
        cantidad: movimientoItemLotes.cantidad,
      })
      .from(movimientoItemLotes)
      .innerJoin(
        movimientoItems,
        eq(movimientoItems.id, movimientoItemLotes.itemId),
      )
      .innerJoin(movimientos, eq(movimientos.id, movimientoItems.movimientoId))
      .innerJoin(productos, eq(productos.id, movimientoItems.productoId))
      .where(
        and(
          eq(movimientoItemLotes.loteId, id),
          producto ? eq(productos.id, producto) : undefined,
        ),
      )
      .orderBy(desc(movimientos.fecha), desc(movimientos.createdAt)),
  ]);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link href="/stock" className="text-sm underline">
        ← Stock
      </Link>
      <h1 className="text-2xl font-semibold">Historial · {lote.nombre}</h1>
      <section className="rounded-xl border bg-card p-4">
        <p>
          Elaboración: {fmtDate(lote.fechaElaboracion)} · Vencimiento:{" "}
          {fmtDate(lote.fechaVencimiento)} · Origen: {lote.vencimientoOrigen}
        </p>
        {lote.vencimientoMotivo && (
          <p className="mt-2 text-sm">
            Última corrección: {lote.vencimientoMotivo}
          </p>
        )}
        <p className="mt-2 text-sm">
          {ordenes.length
            ? ordenes
                .map(
                  (o) =>
                    `Orden ${o.id.slice(0, 8)} · ${o.estado} · cierre ${fmtDate(o.fechaCierre)}`,
                )
                .join(" / ")
            : "Saldo histórico / lote sin orden de producción. Las fechas requieren respaldo."}
        </p>
      </section>
      <div className="overflow-auto rounded-xl border bg-card">
        <table className="w-full min-w-[650px] text-left text-sm [&_td]:p-3 [&_th]:p-3">
          <thead>
            <tr>
              {[
                "Fecha",
                "Producto",
                "Tipo",
                "Cantidad",
                "Origen",
                "Estado",
                "Detalle",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t">
                <td>{fmtDate(r.m.fecha)}</td>
                <td>{r.p}</td>
                <td>{r.m.tipo}</td>
                <td>{r.cantidad}</td>
                <td>{r.m.origen}</td>
                <td>{r.m.estado}</td>
                <td>
                  <Link href={`/movimientos/${r.m.id}`} className="underline">
                    Ver movimiento
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {r.m.observaciones}
                  </p>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
