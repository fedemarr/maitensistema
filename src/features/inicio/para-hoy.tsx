"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import { marcarVistoInicio } from "./actions";
import { firmaLinea, type LineaInicio } from "./schema";

const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const fechaLarga = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
};

/** Encabezado + "Para hacer hoy" (§2, §5): filtro Mías / Todas y tilde "visto". */
export function ParaHoy({
  lineas: inicial,
  usuarioId,
  nombre,
  hoy,
}: {
  lineas: LineaInicio[];
  usuarioId: string;
  nombre: string;
  hoy: string;
}) {
  const [lineas, setLineas] = useState(inicial);
  const [filtro, setFiltro] = useState<"mias" | "todas">("mias");
  const [, start] = useTransition();

  // Mías = las que tienen al usuario como responsable; las que no tienen
  // responsable (no se encontró la socia) se muestran a todos.
  const esMia = (l: LineaInicio) => !l.responsableId || l.responsableId === usuarioId;
  const visibles = lineas
    .filter((l) => filtro === "todas" || esMia(l))
    .sort((a, b) => Number(!!a.visto) - Number(!!b.visto));
  const abiertas = visibles.filter((l) => !l.visto);
  const misAbiertas = lineas.filter((l) => esMia(l) && !l.visto).length;
  const totalAbiertas = lineas.filter((l) => !l.visto).length;

  const tildar = (l: LineaInicio) => {
    const visto = !l.visto;
    setLineas((ls) => ls.map((x) => (x.tipo === l.tipo && x.clave === l.clave ? { ...x, visto } : x)));
    start(async () => {
      const r = await marcarVistoInicio({ tipo: l.tipo, clave: l.clave, firma: firmaLinea(l), visto });
      if (!r.ok) {
        toast.error(r.error);
        setLineas((ls) => ls.map((x) => (x.tipo === l.tipo && x.clave === l.clave ? { ...x, visto: !visto } : x)));
      }
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Hola, {nombre}</h1>
          <p className="text-sm text-muted-foreground">
            {misAbiertas === 0
              ? "Nada tuyo para hoy"
              : `${misAbiertas} ${misAbiertas === 1 ? "cosa tuya" : "cosas tuyas"} para hoy`}{" "}
            · {totalAbiertas} en total
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{fechaLarga(hoy)}</p>
      </div>

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="font-semibold">
            Para hacer hoy{" "}
            <span className="text-xs font-normal text-muted-foreground">
              · {abiertas.length} pendiente{abiertas.length === 1 ? "" : "s"} ·{" "}
              {abiertas.filter((l) => l.urgencia === "VENCIDO").length} vencida
              {abiertas.filter((l) => l.urgencia === "VENCIDO").length === 1 ? "" : "s"}
            </span>
          </h2>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            Mostrar
            <div className="inline-flex overflow-hidden rounded-lg border">
              {(
                [
                  ["mias", "Mías"],
                  ["todas", "Todas"],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFiltro(k)}
                  className={`px-3 py-1.5 text-xs ${filtro === k ? "bg-primary font-semibold text-primary-foreground" : ""}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        </div>
        {visibles.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nada pendiente.</p>
        ) : (
          <ul>
            {visibles.map((l) => (
              <li
                key={`${l.tipo}-${l.clave}`}
                className={`flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0 ${l.visto ? "opacity-45" : ""}`}
              >
                <span
                  className={`grid size-9 shrink-0 place-items-center rounded-lg text-base ${
                    l.urgencia === "VENCIDO"
                      ? "bg-red-100 dark:bg-red-950"
                      : l.urgencia === "HOY"
                        ? "bg-amber-100 dark:bg-amber-950"
                        : "bg-muted"
                  }`}
                  aria-hidden
                >
                  {l.icono}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-semibold ${l.visto ? "line-through" : ""}`}>
                    {l.titulo}{" "}
                    {l.urgencia === "VENCIDO" ? (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800 dark:bg-red-950 dark:text-red-200">
                        vencido
                      </span>
                    ) : l.urgencia === "HOY" ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                        hoy
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-xs text-muted-foreground" title={`${l.modulo} · ${l.detalle}`}>
                    {l.modulo} · {l.detalle}
                  </p>
                </div>
                {l.responsable && (
                  <span className="hidden rounded-full bg-primary/80 px-2 py-0.5 text-[11px] font-bold text-primary-foreground sm:inline">
                    {l.responsable.split(" ")[0]}
                  </span>
                )}
                {!l.visto && (
                  <Button size="sm" render={<Link href={l.href} />}>
                    {l.boton}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => tildar(l)}
                  title={l.visto ? "Volver a mostrar" : "Marcar como visto (vuelve mañana si sigue pendiente)"}
                  aria-label={l.visto ? "Volver a mostrar" : "Marcar como visto"}
                >
                  {l.visto ? "↺" : "✓"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
