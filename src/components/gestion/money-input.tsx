"use client";
import { useState } from "react";
import { Input } from "@/components/ui/input";
export function formatoImporte(s: string) {
  const neg = s.startsWith("-") ? "-" : "",
    clean = s.replace(/[^\d,]/g, ""),
    [entero, ...dec] = clean.split(",");
  return (
    neg +
    (entero.replace(/^0+(?=\d)/, "") || "").replace(
      /\B(?=(\d{3})+(?!\d))/g,
      ".",
    ) +
    (dec.length ? "," + dec.join("").slice(0, 4) : "")
  );
}
export function MoneyInput({
  value,
  onChange,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: number;
  onChange: (n: number) => void;
}) {
  const [local, setLocal] = useState<string | null>(null);
  return (
    <Input
      {...props}
      type="text"
      inputMode="decimal"
      value={
        local ??
        (value
          ? value.toLocaleString("es-AR", { maximumFractionDigits: 4 })
          : "")
      }
      onFocus={() =>
        setLocal(
          value
            ? value.toLocaleString("es-AR", { maximumFractionDigits: 4 })
            : "",
        )
      }
      onChange={(e) => {
        const s = formatoImporte(e.target.value);
        setLocal(s);
        onChange(Number(s.replaceAll(".", "").replace(",", ".")) || 0);
      }}
      onBlur={() => setLocal(null)}
    />
  );
}
