"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/gestion/money-input";
import { Campo, Tarjeta } from "@/components/gestion/primitives";
import { completarPrecio } from "@/features/afip/importes";
import { fmtMoney } from "@/lib/format";
import { guardarEnvioVenta } from "./envio-actions";
export function EnvioVenta({
  id,
  bruto,
  descripcion,
  productosTotal,
  editable,
  tiendaTotal,
}: {
  id: string;
  bruto: string;
  descripcion: string | null;
  productosTotal: number;
  editable: boolean;
  tiendaTotal: string | null;
}) {
  const [par, setPar] = useState(
      completarPrecio({ precioBruto: Number(bruto), ancla: "bruto" }),
    ),
    [desc, setDesc] = useState(descripcion ?? ""),
    [pending, start] = useTransition(),
    router = useRouter();
  return (
    <Tarjeta>
      <h2 className="mb-3 font-semibold">Envío cobrado al cliente</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <Campo label="Descripción del envío">
          <Input
            disabled={!editable}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
        </Campo>
        <Campo label="Envío neto">
          <MoneyInput
            disabled={!editable}
            value={par.precioNeto}
            onChange={(n) =>
              setPar(completarPrecio({ precioNeto: n, ancla: "neto" }))
            }
          />
        </Campo>
        <Campo label="Envío con IVA">
          <MoneyInput
            disabled={!editable}
            value={par.precioBruto}
            onChange={(n) =>
              setPar(completarPrecio({ precioBruto: n, ancla: "bruto" }))
            }
          />
        </Campo>
      </div>
      <p className="mt-3 text-sm">
        Productos {fmtMoney(productosTotal)} + envío {fmtMoney(par.precioBruto)}{" "}
        ={" "}
        <b>
          Total que paga el cliente {fmtMoney(productosTotal + par.precioBruto)}
        </b>
        {tiendaTotal !== null &&
          ` · Total Tienda Nube ${fmtMoney(tiendaTotal)}`}
      </p>
      {tiendaTotal !== null &&
        Math.abs(productosTotal + par.precioBruto - Number(tiendaTotal)) >
          0.05 && (
          <p className="mt-2 text-sm text-destructive">
            El total no cierra con Tienda Nube. Revisá productos, descuentos y
            envío antes de facturar.
          </p>
        )}
      {editable && (
        <Button
          className="mt-3"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await guardarEnvioVenta(id, {
                bruto: par.precioBruto,
                descripcion: desc,
              });
              if (!r.ok) toast.error(r.error);
              else {
                toast.success("Envío guardado.");
                router.refresh();
              }
            })
          }
        >
          Guardar envío
        </Button>
      )}
    </Tarjeta>
  );
}
