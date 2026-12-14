"use client";
import { etiquetaIva,pastillaIva } from "@/lib/iva";

import { Fecha } from "@/components/gestion/fecha";
import Link from "next/link";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Grid } from "@/components/gestion/primitives";
import type { ProveedorListItem } from "@/features/proveedores/queries";
import { fmtMoney } from "@/lib/format";
export function ProveedoresList({
  proveedores: p,
}: {
  proveedores: ProveedorListItem[];
  editable: boolean;
}) {
  const [q, setQ] = useState("");
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {p.filter((p) => p.activo).length} activos · Debemos{" "}
        {fmtMoney(p.reduce((a, p) => a + p.saldoCc, 0))} · Vencido{" "}
        {fmtMoney(p.reduce((a, p) => a + p.vencido, 0))}
      </p>
      <Input
        className="max-w-md"
        value={q}
        placeholder="Buscar proveedor, CUIT o alias…"
        onChange={(e) => setQ(e.target.value)}
      />
      <Grid
        rows={p.filter((p) =>
          [p.nombre, p.nombreFantasia, p.cuit, p.alias]
            .join(" ")
            .toLowerCase()
            .includes(q.toLowerCase()),
        )}
        columns={[
          {
            title: "Proveedor",
            value: (r) => r.nombre,
            render: (r) => (
              <Link
                href={`/proveedores/${r.id}`}
                className="font-medium hover:underline"
              >
                {r.nombreFantasia || r.nombre}
                <small className="block text-muted-foreground">
                  {r.nombreFantasia ? r.nombre + " · " : ""}
                  {r.cuit}
                </small>
              </Link>
            ),
          },
          { title: "Concepto", value: (r) => r.concepto ?? "Completar" },
          {
            title: "Cond. IVA",
            value: (r) => etiquetaIva(r.condicionIva),
            render: r => <span className="rounded-full bg-muted px-2 py-1 text-xs font-semibold">{pastillaIva(r.condicionIva,true)}</span>,
          },
          {
            title: "Contacto",
            value: (r) =>
              [r.contactoNombre, r.email, r.telefono]
                .filter(Boolean)
                .join(" · "),
          },
          { title: "Plazo", value: (r) => r.plazoDias },
          {
            title: "Comprado 12 m",
            value: (r) => r.comprado,
            render: (r) => fmtMoney(r.comprado),
          },
          {
            title: "Le debemos",
            value: (r) => r.saldoCc,
            render: (r) => (
              <span>
                {fmtMoney(r.saldoCc)}
                {r.vencido > 0 && (
                  <small className="block text-destructive">
                    Vencido {fmtMoney(r.vencido)}
                  </small>
                )}
              </span>
            ),
          },
          { title: "Próx. venc.", value: (r) => r.proximo ?? "—", render:r=><Fecha value={r.proximo}/> },
          { title: "Estado", value: (r) => (r.activo ? "Activo" : "Inactivo") },
        ]}
      />
    </div>
  );
}
