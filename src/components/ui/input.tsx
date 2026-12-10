"use client";
import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";

import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  if (type === "number")
    return <NumericInput className={className} {...props} />;
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

/** Conserva el contrato numérico de los formularios y muestra formato argentino. */
function NumericInput({
  value,
  defaultValue,
  onChange,
  name,
  ...props
}: React.ComponentProps<"input">) {
  const [texto, setTexto] = React.useState<string | null>(null);
  const format = (v: unknown) =>
    v == null || v === ""
      ? ""
      : Number(v).toLocaleString("es-AR", { maximumFractionDigits: 6 });
  return (
    <>
      <Input
        {...props}
        type="text"
        inputMode="decimal"
        value={texto ?? format(value ?? defaultValue)}
        onFocus={() => setTexto(format(value ?? defaultValue))}
        onBlur={() => setTexto(null)}
        onChange={(e) => {
          const raw = e.target.value.replace(/[^\d,\-]/g, "");
          const [entero, ...dec] = raw.split(",");
          const display =
            entero.replace(/\B(?=(\d{3})+(?!\d))/g, ".") +
            (dec.length ? "," + dec.join("").slice(0, 6) : "");
          setTexto(display);
          const canonical = raw.replace(",", ".");
          const target = new Proxy(e.target, {
            get: (t, p) =>
              p === "value"
                ? canonical
                : p === "valueAsNumber"
                  ? Number(canonical)
                  : Reflect.get(t, p, t),
          });
          onChange?.(
            Object.assign(Object.create(e), { target, currentTarget: target }),
          );
        }}
      />
      {name && (
        <input type="hidden" name={name} value={value ?? defaultValue ?? ""} />
      )}
    </>
  );
}

export { Input };
