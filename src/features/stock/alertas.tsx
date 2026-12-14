import Link from "next/link";
import type { StockProducto } from "./queries";
import { fmtDate } from "@/lib/format";
export function AlertasStock({ productos }: { productos: StockProducto[] }) {
  const lotes = productos.flatMap((p) =>
    p.lotes
      .filter(
        (l) =>
          l.total > 0 && ["proximo", "urgente", "vencido"].includes(l.estado),
      )
      .map((l) => ({ ...l, producto: p.nombre })),
  );
  const minimos = productos.filter((p) => p.estado !== "ok");
  if (!lotes.length && !minimos.length) return null;
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <h2 className="font-semibold">Stock que necesita atención</h2>
      {lotes.map((l) => (
        <p
          key={`${l.producto}-${l.id}`}
          className={
            l.estado === "vencido" || l.estado === "urgente"
              ? "text-sm text-destructive"
              : "text-sm text-amber-700"
          }
        >
          <Link href="/stock?tab=vencimientos" prefetch={false}>
            {l.producto} · {l.lote}:{" "}
            {l.estado === "vencido" ? "vencido" : "vence"}{" "}
            {fmtDate(l.vencimiento)} · {l.total} u{" "}
            {l.enConsignacion > 0 ? `(${l.enConsignacion} en clientes)` : ""}
          </Link>
        </p>
      ))}
      {minimos.map((p) => (
        <p
          key={p.id}
          className={`text-sm ${p.estado === "cerca" ? "text-amber-700" : "text-destructive"}`}
        >
          <b>{p.nombre}</b> ·{" "}
          {p.estado === "cerca" ? "Cerca del mínimo" : "Bajo mínimo"}:{" "}
          {p.enDeposito} u en depósito / mínimo {p.minimo} u.{" "}
          <Link
            className="underline"
            href={`/produccion?producto=${p.id}`}
            prefetch={false}
          >
            Planificar producción
          </Link>
        </p>
      ))}
    </section>
  );
}
