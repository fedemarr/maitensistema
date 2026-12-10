"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type DatosExterna = {
  tipoComprobante: "A" | "B" | "C";
  puntoVenta: string;
  numero: string;
  fechaEmision: string;
  pdf: File | null;
};

export const externaVacia = (tipo: "A" | "B" = "B"): DatosExterna => ({
  tipoComprobante: tipo,
  puntoVenta: "",
  numero: "",
  fechaEmision: new Date().toISOString().slice(0, 10),
  pdf: null,
});

/** Errores que se ven sin ir al servidor (el servidor repite todo, más PV del sistema y duplicados). */
export function erroresLocales(d: DatosExterna): string[] {
  const e: string[] = [];
  if (!/^\d{1,5}$/.test(d.puntoVenta.trim())) e.push("Punto de venta: hasta 5 dígitos.");
  if (!/^\d{1,8}$/.test(d.numero.trim())) e.push("Número: hasta 8 dígitos.");
  if (!d.fechaEmision) e.push("La fecha de emisión es obligatoria.");
  return e;
}

/** Tipo / punto de venta / número / fecha / PDF de una factura emitida en ARCA (adenda v1.5 §3.3). */
export function CamposExterna({
  datos,
  onChange,
  puntoVentaSistema,
  conPdf = true,
  pdfActual,
}: {
  datos: DatosExterna;
  onChange: (d: DatosExterna) => void;
  puntoVentaSistema: number;
  conPdf?: boolean;
  /** Corrigiendo: ya hay un PDF cargado (si no se elige otro, se conserva). */
  pdfActual?: boolean;
}) {
  const set = (p: Partial<DatosExterna>) => onChange({ ...datos, ...p });
  const pvSistema = String(puntoVentaSistema).padStart(5, "0");
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <div className="grid gap-1.5">
        <Label className="text-xs">Tipo *</Label>
        <Select
          items={["A", "B", "C"].map((t) => ({ label: t, value: t }))}
          value={datos.tipoComprobante}
          onValueChange={(v) => set({ tipoComprobante: (v as "A" | "B" | "C") ?? "B" })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {["A", "B", "C"].map((t) => (
              <SelectItem key={t} value={t}>
                {t}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label className="text-xs">Punto de venta *</Label>
        <Input
          inputMode="numeric"
          maxLength={5}
          placeholder="00002"
          value={datos.puntoVenta}
          onChange={(e) => set({ puntoVenta: e.target.value.replace(/\D/g, "") })}
          onBlur={() => datos.puntoVenta && set({ puntoVenta: datos.puntoVenta.padStart(5, "0") })}
        />
        <span className="text-[11px] text-muted-foreground">El {pvSistema} es el del sistema: no se acepta.</span>
      </div>
      <div className="grid gap-1.5">
        <Label className="text-xs">Número *</Label>
        <Input
          inputMode="numeric"
          maxLength={8}
          placeholder="00000154"
          value={datos.numero}
          onChange={(e) => set({ numero: e.target.value.replace(/\D/g, "") })}
          onBlur={() => datos.numero && set({ numero: datos.numero.padStart(8, "0") })}
        />
      </div>
      <div className="grid gap-1.5">
        <Label className="text-xs">Fecha de emisión *</Label>
        <Input type="date" value={datos.fechaEmision} onChange={(e) => set({ fechaEmision: e.target.value })} />
      </div>
      {conPdf ? (
        <div className="grid gap-1.5 sm:col-span-4">
          <Label className="text-xs">
            PDF de ARCA <span className="font-normal text-muted-foreground">(opcional)</span>
          </Label>
          <Input
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => set({ pdf: e.target.files?.[0] ?? null })}
          />
          <span className="text-[11px] text-muted-foreground">
            {pdfActual && !datos.pdf
              ? "Ya tiene un PDF cargado; elegí otro solo si querés reemplazarlo."
              : "Si se adjunta, queda disponible para descargar y reenviar por mail como las del sistema."}
          </span>
        </div>
      ) : null}
    </div>
  );
}
