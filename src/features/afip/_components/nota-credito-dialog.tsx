"use client";
import { useState } from "react";
import { toast } from "sonner";
import { cargarDatosFactura } from "@/features/facturacion/actions";
import { FacturaModal } from "@/features/facturacion/form";
import type { DatosFacturacion } from "@/features/facturacion/queries";
export function NotaCreditoDialog({
  movimientoId,
  trigger,
  onEmitida,
}: {
  movimientoId: string;
  trigger: React.ReactNode;
  onEmitida?: () => void;
}) {
  const [open, setOpen] = useState(false),
    [data, setData] = useState<DatosFacturacion | null>(null);
  return (
    <>
      <span
        className="inline-flex cursor-pointer"
        onClick={async () => {
          try {
            const d = await cargarDatosFactura();
            setData(d);
            setOpen(true);
          } catch {
            toast.error("No se pudieron cargar los comprobantes.");
          }
        }}
      >
        {trigger}
      </span>
      {data && (
        <FacturaModal
          data={data}
          tipo="nc"
          facturaRefId={
            data.comprobantes.find(
              (f) =>
                f.movimientoId === movimientoId &&
                ["A", "B"].includes(f.tipoComprobante),
            )?.id
          }
          open={open}
          onOpenChange={(o) => {
            setOpen(o);
            if (!o) onEmitida?.();
          }}
        />
      )}
    </>
  );
}
