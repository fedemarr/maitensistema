"use client";

import { useId } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { localidadesDe, PROVINCIAS } from "@/lib/geo";

/**
 * Par Provincia / Localidad (adenda v1.13 D-99): la localidad sugiere barrios
 * de CABA o partidos de Buenos Aires según la provincia, y admite texto libre.
 */
export function ProvinciaLocalidad({
  provincia,
  localidad,
  onChange,
  disabled,
}: {
  provincia: string;
  localidad: string;
  onChange: (v: { provincia: string; localidad: string }) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const sugeridas = localidadesDe(provincia);
  const opciones =
    provincia && !(PROVINCIAS as readonly string[]).includes(provincia)
      ? [...PROVINCIAS, provincia]
      : PROVINCIAS;
  return (
    <>
      <div className="grid gap-1.5">
        <Label className="text-xs" htmlFor={`${id}-p`}>
          Provincia
        </Label>
        <select
          id={`${id}-p`}
          disabled={disabled}
          className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
          value={provincia}
          onChange={(e) => onChange({ provincia: e.target.value, localidad: "" })}
        >
          <option value="">—</option>
          {opciones.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1.5">
        <Label className="text-xs" htmlFor={`${id}-l`}>
          {provincia === "CABA" ? "Barrio" : provincia === "Buenos Aires" ? "Partido / localidad" : "Localidad"}
        </Label>
        <Input
          id={`${id}-l`}
          disabled={disabled}
          list={sugeridas.length ? `${id}-lista` : undefined}
          value={localidad}
          placeholder={sugeridas.length ? "escribí y elegí" : ""}
          onChange={(e) => onChange({ provincia, localidad: e.target.value })}
        />
        {sugeridas.length > 0 && (
          <datalist id={`${id}-lista`}>
            {sugeridas.map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
        )}
      </div>
    </>
  );
}
