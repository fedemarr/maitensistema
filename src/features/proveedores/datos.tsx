"use client";
import { etiquetaIva } from "@/lib/iva";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tarjeta } from "@/components/gestion/primitives";
import type { Proveedor } from "./queries";
export function DatosProveedor({
  p,
  concepto,
}: {
  p: Proveedor;
  concepto: string;
}) {
  const [tab, setTab] = useState("fiscal");
  const fields =
    tab === "fiscal"
      ? [
          ["Razón social", p.nombre],
          ["CUIT", p.cuit],
          ["Condición IVA", etiquetaIva(p.condicionIva)],
          ["Domicilio", p.domicilio],
          ["Provincia / localidad", [p.localidad, p.provincia].filter(Boolean).join(", ") || null],
        ]
      : tab === "contacto"
        ? [
            ["Persona", p.contactoNombre],
            ["Rol", p.contactoRol],
            ["Teléfono", p.telefono],
            ["Mail de contacto", p.email],
            ["Mail de pago", p.mailPago || p.email],
          ]
        : [
            ["Concepto", concepto],
            ["Plazo", `${p.plazoDias} días`],
            ["Forma de pago", p.formaPago],
            ["Socia", p.socia],
            ["Banco", p.banco],
            ["CBU", p.cbu],
            ["Alias", p.alias],
            ["Titular", p.titular],
          ];
  return (
    <Tarjeta>
      <div className="mb-5 flex gap-2">
        {["fiscal", "contacto", "comercial"].map((t) => (
          <Button
            key={t}
            variant={tab === t ? "default" : "ghost"}
            onClick={() => setTab(t)}
          >
            {t === "fiscal"
              ? "Datos fiscales"
              : t === "contacto"
                ? "Contacto"
                : "Comercial y bancos"}
          </Button>
        ))}
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs uppercase text-muted-foreground">{label}</dt>
            <dd className="mt-1 flex items-center gap-2 text-sm">
              {value || "—"}
              {value && ["CBU", "Alias"].includes(label!) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void navigator.clipboard.writeText(value!)}
                >
                  Copiar
                </Button>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {p.titular && p.titular.toLowerCase() !== p.nombre.toLowerCase() && (
        <p className="mt-4 text-sm text-amber-700">
          Titular distinto de la razón social: verificá los datos antes de
          pagar.
        </p>
      )}
      {p.notas && <p className="mt-5 border-t pt-4 text-sm">{p.notas}</p>}
    </Tarjeta>
  );
}
