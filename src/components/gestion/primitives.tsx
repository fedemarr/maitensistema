"use client";
import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
export function Campo({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}
export function Elegir(props: React.ComponentProps<"select">) {
  return (
    <select
      {...props}
      className={`h-9 w-full rounded-lg border bg-background px-2 text-sm ${props.className ?? ""}`}
    />
  );
}
export function Tarjeta({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border bg-card p-5 ${className}`}>
      {children}
    </section>
  );
}
export function Grid<T>({
  rows,
  columns,
  empty = "No hay registros.",
}: {
  rows: T[];
  columns: {
    title: string;
    value: (r: T) => string | number;
    render?: (r: T) => ReactNode;
  }[];
  empty?: string;
}) {
  const [filtros, setFiltros] = useState<Record<string, string>>({}),
    [sort, setSort] = useState({ key: "", desc: false });
  const visibles = rows
    .filter((r) =>
      columns.every((c) =>
        String(c.value(r))
          .toLowerCase()
          .includes((filtros[c.title] ?? "").toLowerCase()),
      ),
    )
    .sort((a, b) => {
      const c = columns.find((c) => c.title === sort.key);
      if (!c) return 0;
      const av = c.value(a),
        bv = c.value(b);
      return (
        (typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv))) * (sort.desc ? -1 : 1)
      );
    });
  return (
    <div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50">
            <tr>
              {columns.map((c) => (
                <th key={c.title} className="p-3 align-top">
                  <button
                    type="button"
                    className="mb-2 block font-medium"
                    onClick={() =>
                      setSort({
                        key: c.title,
                        desc: sort.key === c.title ? !sort.desc : false,
                      })
                    }
                  >
                    {c.title}{" "}
                    {sort.key === c.title ? (sort.desc ? "↓" : "↑") : "↕"}
                  </button>
                  <Input
                    aria-label={`Filtrar ${c.title}`}
                    placeholder="Filtrar…"
                    value={filtros[c.title] ?? ""}
                    onChange={(e) =>
                      setFiltros({ ...filtros, [c.title]: e.target.value })
                    }
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibles.map((r, i) => (
              <tr className="border-t hover:bg-muted/20" key={i}>
                {columns.map((c) => (
                  <td key={c.title} className="p-3">
                    {c.render ? c.render(r) : c.value(r)}
                  </td>
                ))}
              </tr>
            ))}
            {!visibles.length && (
              <tr>
                <td
                  className="p-8 text-center text-muted-foreground"
                  colSpan={columns.length}
                >
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {visibles.length} de {rows.length} registros
      </p>
    </div>
  );
}
