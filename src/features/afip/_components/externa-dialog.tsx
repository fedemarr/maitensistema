"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CONDICION_IVA_LABEL, type CondicionIva } from "@/features/clientes/schema";
import { registrarFacturaExterna } from "../actions";
import { avisoTipoExterna, numeroComprobante, tipoFacturaEsperado } from "../schema";
import { CamposExterna, erroresLocales, externaVacia, type DatosExterna } from "./campos-externa";
import { subirPdfExterna } from "./subir-pdf";

export type ExternaActual = {
  tipoComprobante: string;
  puntoVenta: number;
  numero: number;
  fechaEmision: string | null;
  conPdf: boolean;
};

/**
 * "Ya está facturada en ARCA" (adenda v1.5 §3.3) o, si `actual` viene, "Corregir
 * número" (solo error de tipeo, queda en la auditoría).
 */
export function ExternaDialog({
  open,
  onOpenChange,
  movimientoId,
  cliente,
  condicionIva,
  puntoVentaSistema,
  actual,
  onGuardada,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  movimientoId: string;
  cliente: string;
  condicionIva: string | null;
  puntoVentaSistema: number;
  actual?: ExternaActual | null;
  onGuardada?: () => void;
}) {
  const inicial = (): DatosExterna =>
    actual
      ? {
          tipoComprobante: actual.tipoComprobante as "A" | "B" | "C",
          puntoVenta: String(actual.puntoVenta).padStart(5, "0"),
          numero: String(actual.numero).padStart(8, "0"),
          fechaEmision: actual.fechaEmision ?? new Date().toISOString().slice(0, 10),
          pdf: null,
        }
      : externaVacia(tipoFacturaEsperado(condicionIva));
  const [datos, setDatos] = useState<DatosExterna>(inicial);
  const [errores, setErrores] = useState<string[]>([]);
  const [confirmaTipo, setConfirmaTipo] = useState(false);
  const [guardando, startGuardar] = useTransition();

  const aviso = avisoTipoExterna(datos.tipoComprobante, condicionIva, cliente);

  function cambiarOpen(o: boolean) {
    if (o) {
      setDatos(inicial());
      setErrores([]);
      setConfirmaTipo(false);
    }
    onOpenChange(o);
  }

  function guardar() {
    const locales = erroresLocales(datos);
    if (locales.length) {
      setErrores(locales);
      return;
    }
    startGuardar(async () => {
      let pdfPath: string | null | undefined;
      try {
        pdfPath = datos.pdf ? await subirPdfExterna(datos.pdf) : undefined;
      } catch (e) {
        setErrores([e instanceof Error ? e.message : "No se pudo subir el PDF."]);
        return;
      }
      const res = await registrarFacturaExterna(movimientoId, {
        tipoComprobante: datos.tipoComprobante,
        puntoVenta: datos.puntoVenta,
        numero: datos.numero,
        fechaEmision: datos.fechaEmision,
        confirmaTipo,
        pdfPath,
      });
      if (!res.ok) {
        setErrores(res.errores?.length ? res.errores : [res.error]);
        return;
      }
      toast.success(
        actual
          ? "Número corregido · queda en la auditoría"
          : `Factura ${numeroComprobante(datos.tipoComprobante, Number(datos.puntoVenta), Number(datos.numero))} registrada como externa`,
      );
      onOpenChange(false);
      onGuardada?.();
    });
  }

  return (
    <Dialog open={open} onOpenChange={cambiarOpen}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{actual ? "Corregir factura externa" : "Ya está facturada en ARCA"}</DialogTitle>
          <DialogDescription>
            {actual
              ? "Solo para un error de tipeo. El cambio queda registrado con usuario y fecha."
              : "Cargá el comprobante emitido por Comprobantes en línea. El sistema valida que no sea el punto de venta propio y que el número no esté repetido."}
          </DialogDescription>
        </DialogHeader>

        <CamposExterna
          datos={datos}
          onChange={(d) => {
            setDatos(d);
            setErrores([]);
          }}
          puntoVentaSistema={puntoVentaSistema}
          pdfActual={actual?.conPdf}
        />

        <p className="text-xs text-muted-foreground">
          {cliente} es {CONDICION_IVA_LABEL[(condicionIva ?? "consumidor_final") as CondicionIva]}: corresponde Factura{" "}
          <b>{tipoFacturaEsperado(condicionIva)}</b>.
        </p>

        {aviso ? (
          <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={confirmaTipo}
              onChange={(e) => setConfirmaTipo(e.target.checked)}
            />
            <span>
              ⚠️ {aviso} <b>Es correcto igual</b>
            </span>
          </label>
        ) : null}

        {errores.length ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errores.map((e, i) => (
              <p key={i}>⛔ {e}</p>
            ))}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={guardando}>
            Volver
          </Button>
          <Button onClick={guardar} disabled={guardando || (Boolean(aviso) && !confirmaTipo)}>
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
