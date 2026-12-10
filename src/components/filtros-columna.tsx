"use client";

import { Popover } from "@base-ui/react/popover";
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Filtros "estilo Excel" en el encabezado de cada columna (adenda v1.4 §4.2).
 * Genérico: pensado para Clientes y, después, Movimientos, Insumos y
 * Consignaciones. Texto → "contiene"; lista → casillas; fecha → rango con
 * atajos; número → mínimo/máximo (+ un tilde extra opcional, ej. "solo con
 * vencido"). Cada popup ordena ↑/↓, limpia y aplica.
 */

export type TipoColumna = "text" | "list" | "date" | "num";

export type Columna<T> = {
  key: string;
  label: string;
  type: TipoColumna;
  /** Valor para filtrar/ordenar. Fechas: "YYYY-MM-DD". */
  get: (row: T) => string | number | null;
  /** Etiqueta visible de un valor de lista. */
  etiqueta?: (v: string) => string;
  align?: "right";
  /** Tilde extra en columnas numéricas (p. ej. "Solo con vencido"). */
  extra?: { label: string; test: (row: T) => boolean };
};

export type Filtro = {
  txt?: string;
  vals?: string[];
  desde?: string;
  hasta?: string;
  min?: number;
  max?: number;
  extra?: boolean;
};

export type Orden = { key: string; dir: 1 | -1 };

export function pasaFiltros<T>(row: T, cols: Columna<T>[], filtros: Record<string, Filtro>): boolean {
  for (const [k, f] of Object.entries(filtros)) {
    const col = cols.find((c) => c.key === k);
    if (!col) continue;
    const v = col.get(row);
    if (f.vals && !f.vals.includes(String(v ?? ""))) return false;
    if (f.txt && !String(v ?? "").toLowerCase().includes(f.txt.toLowerCase())) return false;
    if (f.desde && (!v || String(v) < f.desde)) return false;
    if (f.hasta && (!v || String(v) > f.hasta)) return false;
    if (f.min !== undefined && (v === null || Number(v) < f.min)) return false;
    if (f.max !== undefined && (v === null || Number(v) > f.max)) return false;
    if (f.extra && col.extra && !col.extra.test(row)) return false;
  }
  return true;
}

export function ordenar<T>(rows: T[], cols: Columna<T>[], orden: Orden): T[] {
  const col = cols.find((c) => c.key === orden.key);
  if (!col) return rows;
  return [...rows].sort((a, b) => {
    const va = col.get(a);
    const vb = col.get(b);
    if (va === vb) return 0;
    if (va === null || va === "") return 1; // vacíos siempre al final
    if (vb === null || vb === "") return -1;
    const cmp =
      typeof va === "number" && typeof vb === "number"
        ? va - vb
        : String(va).localeCompare(String(vb), "es", { sensitivity: "base" });
    return cmp * orden.dir;
  });
}

const fmtF = (s?: string) => (s ? s.split("-").reverse().join("/") : "…");

/** Texto corto de un filtro activo, para las etiquetas de arriba de la tabla. */
export function describirFiltro<T>(col: Columna<T>, f: Filtro): string {
  if (f.vals) return f.vals.map((v) => (col.etiqueta ? col.etiqueta(v) : v || "(vacío)")).join(", ");
  if (f.txt) return `"${f.txt}"`;
  if (f.desde || f.hasta) return `${fmtF(f.desde)} → ${fmtF(f.hasta)}`;
  const partes: string[] = [];
  if (f.min !== undefined) partes.push(`≥ ${f.min}`);
  if (f.max !== undefined) partes.push(`≤ ${f.max}`);
  if (f.extra && col.extra) partes.push(col.extra.label.toLowerCase());
  return partes.join(" ");
}

function iso(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function atajo(cual: "mes" | "anterior" | "12m"): { desde: string; hasta: string } {
  const hoy = new Date();
  if (cual === "mes") return { desde: iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), hasta: iso(hoy) };
  if (cual === "anterior") {
    return {
      desde: iso(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)),
      hasta: iso(new Date(hoy.getFullYear(), hoy.getMonth(), 0)),
    };
  }
  const d = new Date(hoy);
  d.setFullYear(d.getFullYear() - 1);
  return { desde: iso(d), hasta: iso(hoy) };
}

export function EncabezadoFiltro<T>({
  col,
  rows,
  filtro,
  orden,
  onFiltro,
  onOrden,
}: {
  col: Columna<T>;
  /** Filas para armar la lista de valores posibles. */
  rows: T[];
  filtro?: Filtro;
  orden: Orden;
  onFiltro: (f: Filtro | undefined) => void;
  onOrden: (o: Orden) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Filtro>({});
  const valores =
    col.type === "list"
      ? [...new Set(rows.map((r) => String(col.get(r) ?? "")))].sort((a, b) =>
          (col.etiqueta?.(a) ?? a).localeCompare(col.etiqueta?.(b) ?? b, "es"),
        )
      : [];

  const activo = !!filtro || orden.key === col.key;

  function abrir(o: boolean) {
    if (o) setDraft(filtro ?? (col.type === "list" ? { vals: valores } : {}));
    setOpen(o);
  }

  function aplicar() {
    let f: Filtro | undefined = { ...draft };
    if (col.type === "list" && f.vals && f.vals.length === valores.length) f = undefined;
    else if (col.type === "text" && !f.txt?.trim()) f = undefined;
    else if (col.type === "date" && !f.desde && !f.hasta) f = undefined;
    else if (col.type === "num" && f.min === undefined && f.max === undefined && !f.extra) f = undefined;
    onFiltro(f);
    setOpen(false);
  }

  const numInput = (k: "min" | "max", label: string) => (
    <label className="grid gap-1 text-xs">
      {label}
      <Input
        type="number"
        className="h-7"
        value={draft[k] ?? ""}
        onChange={(e) =>
          setDraft((d) => ({ ...d, [k]: e.target.value === "" ? undefined : Number(e.target.value) }))
        }
      />
    </label>
  );

  return (
    <Popover.Root open={open} onOpenChange={abrir}>
      <Popover.Trigger
        className={cn(
          "inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-left font-medium hover:bg-muted",
          col.align === "right" && "ml-auto",
          activo && "text-primary",
        )}
      >
        {col.label}
        {orden.key === col.key ? (
          orden.dir > 0 ? <ArrowUpIcon className="size-3" /> : <ArrowDownIcon className="size-3" />
        ) : null}
        <ChevronDownIcon className={cn("size-3", filtro ? "text-primary" : "text-muted-foreground")} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" className="z-50">
          <Popover.Popup className="w-64 space-y-3 rounded-lg bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none">
            <div className="flex gap-1">
              <Button
                size="sm"
                variant={orden.key === col.key && orden.dir > 0 ? "secondary" : "ghost"}
                className="h-7 flex-1 text-xs"
                onClick={() => {
                  onOrden({ key: col.key, dir: 1 });
                  setOpen(false);
                }}
              >
                <ArrowUpIcon className="size-3" /> {col.type === "num" ? "Menor" : "A→Z"}
              </Button>
              <Button
                size="sm"
                variant={orden.key === col.key && orden.dir < 0 ? "secondary" : "ghost"}
                className="h-7 flex-1 text-xs"
                onClick={() => {
                  onOrden({ key: col.key, dir: -1 });
                  setOpen(false);
                }}
              >
                <ArrowDownIcon className="size-3" /> {col.type === "num" ? "Mayor" : "Z→A"}
              </Button>
            </div>

            {col.type === "text" ? (
              <Input
                autoFocus
                className="h-7"
                placeholder="Contiene…"
                value={draft.txt ?? ""}
                onChange={(e) => setDraft({ txt: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && aplicar()}
              />
            ) : null}

            {col.type === "list" ? (
              <div className="space-y-1">
                <div className="flex gap-2 text-xs">
                  <button className="underline" onClick={() => setDraft({ vals: valores })}>
                    Todos
                  </button>
                  <button className="underline" onClick={() => setDraft({ vals: [] })}>
                    Ninguno
                  </button>
                </div>
                <div className="max-h-52 space-y-0.5 overflow-y-auto">
                  {valores.map((v) => (
                    <label key={v} className="flex items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-muted">
                      <input
                        type="checkbox"
                        checked={draft.vals?.includes(v) ?? false}
                        onChange={(e) =>
                          setDraft((d) => ({
                            vals: e.target.checked
                              ? [...(d.vals ?? []), v]
                              : (d.vals ?? []).filter((x) => x !== v),
                          }))
                        }
                      />
                      {col.etiqueta ? col.etiqueta(v) : v || "(vacío)"}
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            {col.type === "date" ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <label className="grid gap-1 text-xs">
                    Desde
                    <Input
                      type="date"
                      className="h-7"
                      value={draft.desde ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, desde: e.target.value || undefined }))}
                    />
                  </label>
                  <label className="grid gap-1 text-xs">
                    Hasta
                    <Input
                      type="date"
                      className="h-7"
                      value={draft.hasta ?? ""}
                      onChange={(e) => setDraft((d) => ({ ...d, hasta: e.target.value || undefined }))}
                    />
                  </label>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ["mes", "Este mes"],
                      ["anterior", "Mes anterior"],
                      ["12m", "12 meses"],
                    ] as const
                  ).map(([k, l]) => (
                    <Button
                      key={k}
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => setDraft(atajo(k))}
                    >
                      {l}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            {col.type === "num" ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  {numInput("min", "Mínimo")}
                  {numInput("max", "Máximo")}
                </div>
                {col.extra ? (
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={!!draft.extra}
                      onChange={(e) => setDraft((d) => ({ ...d, extra: e.target.checked || undefined }))}
                    />
                    {col.extra.label}
                  </label>
                ) : null}
              </div>
            ) : null}

            <div className="flex justify-between gap-2">
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => {
                  onFiltro(undefined);
                  setOpen(false);
                }}
              >
                Limpiar
              </Button>
              <Button size="sm" className="h-7 text-xs" onClick={aplicar}>
                Aplicar
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Etiquetas de filtros activos + "Limpiar todo". */
export function FiltrosActivos<T>({
  cols,
  filtros,
  orden,
  ordenDefault,
  onQuitar,
  onLimpiarTodo,
}: {
  cols: Columna<T>[];
  filtros: Record<string, Filtro>;
  orden: Orden;
  ordenDefault: Orden;
  onQuitar: (key: string) => void;
  onLimpiarTodo: () => void;
}) {
  const claves = Object.keys(filtros);
  const ordenCambiado = orden.key !== ordenDefault.key || orden.dir !== ordenDefault.dir;
  if (claves.length === 0 && !ordenCambiado) {
    return (
      <p className="text-xs text-muted-foreground">
        Sin filtros · tocá ▾ en cualquier encabezado para filtrar u ordenar, como en Excel.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">Filtros activos:</span>
      {claves.map((k) => {
        const col = cols.find((c) => c.key === k);
        if (!col) return null;
        return (
          <span key={k} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-primary">
            {col.label}: {describirFiltro(col, filtros[k])}
            <button onClick={() => onQuitar(k)} aria-label={`Quitar filtro ${col.label}`}>
              <XIcon className="size-3" />
            </button>
          </span>
        );
      })}
      {ordenCambiado ? (
        <span className="rounded-full bg-muted px-2 py-0.5">
          orden: {cols.find((c) => c.key === orden.key)?.label} {orden.dir > 0 ? "↑" : "↓"}
        </span>
      ) : null}
      <button className="underline" onClick={onLimpiarTodo}>
        Limpiar todo
      </button>
    </div>
  );
}
