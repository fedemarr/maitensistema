"use client";
import { useState, useEffect } from "react";
import { toast } from "sonner";
import { cargarDatosFactura } from "@/features/facturacion/actions";
import type { DatosFacturacion } from "@/features/facturacion/queries";
import { FacturaModal } from "@/features/facturacion/form";
export function FacturarDialog({
  movimientoId,
  trigger,
  open: openProp,
  onOpenChange,
  onEmitida,
}: {
  movimientoId: string;
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  onEmitida?: () => void;
}) {
  const [local, setLocal] = useState(false),
    [data, setData] = useState<DatosFacturacion | null>(null),
    open = openProp ?? local;
  const setOpen = (v: boolean) => {
    setLocal(v);
    onOpenChange?.(v);
    if (!v) onEmitida?.();
  };
  useEffect(() => {
    let active = true;
    if (open)
      cargarDatosFactura()
        .then((d) => {
          if (active) setData(d);
        })
        .catch(() =>
          toast.error("No se pudieron cargar los datos de facturación."),
        );
    return () => {
      active = false;
    };
  }, [open]);
  return (
    <>
      {trigger && (
        <span
          className="inline-flex cursor-pointer"
          onClick={() => setOpen(true)}
        >
          {trigger}
        </span>
      )}
      {data && (
        <FacturaModal
          data={data}
          movimientoId={movimientoId}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}
