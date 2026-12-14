"use client";

import { ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fmtDate, fmtDateHora } from "@/lib/format";
import { marcarSinComprobante, reenviarFactura, volverAPendiente } from "../actions";
import { numeroComprobante, type EstadoFacturacion } from "../schema";
import { ExternaDialog } from "./externa-dialog";
import { FacturarDialog } from "./facturar-dialog";

export type ComprobanteInfo = {
  movimientoId: string;
  /** "vigente" | "anulado" | "con_nc_total". */
  estado: string;
  estadoFacturacion: EstadoFacturacion | null;
  cliente: string | null;
  clienteCondicionIva: string | null;
  /** Detalle legible de la venta ("2 × Crema…") para el diálogo de sin comprobante. */
  detalle?: string;
  facturacionPor: string | null;
  facturacionEn: Date | null;
  factura: {
    id: string;
    tipo: string;
    puntoVenta: number;
    numero: number;
    origen: string;
    conPdf: boolean;
    fechaEmision: string | null;
    enviada: boolean | null;
    enviadoA: string | null;
    enviadaEn: Date | null;
    envioError: string | null;
  } | null;
};

const primerNombre = (s: string | null) => (s ?? "").trim().split(/\s+/)[0] || "—";
const diaMes = (d: Date | null) => (d ? fmtDate(d).slice(0, 5) : "");

/**
 * Columna Comprobante de Movimientos (adenda v1.5 §3.1): muestra el estado de
 * facturación de la venta y, en el menú ▾, solo las acciones válidas para ese
 * estado; las que no, deshabilitadas con el motivo.
 */
export function ComprobanteCelda({
  info,
  puedeEscribir,
  puntoVentaSistema,
}: {
  info: ComprobanteInfo;
  puedeEscribir: boolean;
  puntoVentaSistema: number;
}) {
  const router = useRouter();
  const [dialogo, setDialogo] = useState<null | "facturar" | "externa" | "corregir" | "sin">(null);
  const [pendiente, startAccion] = useTransition();
  const refrescar = () => router.refresh();
  const est = info.estadoFacturacion;
  const vigente = info.estado === "vigente";
  const f = info.factura;

  if (!est) return <span className="text-muted-foreground">—</span>;

  function accion(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, ok: string) {
    startAccion(async () => {
      const res = await fn();
      if (!res.ok) toast.error(res.error);
      else toast.success(ok);
      setDialogo(null);
      refrescar();
    });
  }

  const quien = info.facturacionPor ? `${primerNombre(info.facturacionPor)} · ${diaMes(info.facturacionEn)}` : null;

  const menu = (items: React.ReactNode) =>
    puedeEscribir && vigente ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="outline" size="icon-sm" className="size-6" aria-label="Más acciones del comprobante" />}
        >
          <ChevronDownIcon className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  const item = (label: string, sub: string, onClick?: () => void) => (
    <DropdownMenuItem disabled={!onClick} onClick={onClick} className="flex-col items-start gap-0">
      <span>{label}</span>
      <span className="text-[11px] text-muted-foreground">{sub}</span>
    </DropdownMenuItem>
  );

  const dialogos = (
    <>
      {dialogo === "facturar" ? (
        <FacturarDialog
          movimientoId={info.movimientoId}
          open
          onOpenChange={(o) => !o && setDialogo(null)}
          onEmitida={refrescar}
        />
      ) : null}
      {dialogo === "externa" || dialogo === "corregir" ? (
        <ExternaDialog
          open
          onOpenChange={(o) => !o && setDialogo(null)}
          movimientoId={info.movimientoId}
          cliente={info.cliente ?? "El cliente"}
          condicionIva={info.clienteCondicionIva}
          puntoVentaSistema={puntoVentaSistema}
          actual={
            dialogo === "corregir" && f
              ? { tipoComprobante: f.tipo, puntoVenta: f.puntoVenta, numero: f.numero, fechaEmision: f.fechaEmision, conPdf: f.conPdf }
              : null
          }
          onGuardada={refrescar}
        />
      ) : null}
      <Dialog open={dialogo === "sin"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Marcar sin comprobante</DialogTitle>
            <DialogDescription>
              La venta de <b>{info.cliente ?? "sin cliente"}</b>
              {info.detalle ? ` (${info.detalle})` : ""} queda sin factura. Sigue sumando como ingreso en Reportes y
              en la ficha del cliente; en Contabilidad <b>no genera IVA débito</b>. Podés volverla a pendiente cuando
              quieras.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogo(null)} disabled={pendiente}>
              Volver
            </Button>
            <Button
              disabled={pendiente}
              onClick={() =>
                accion(() => marcarSinComprobante(info.movimientoId), "Marcada sin comprobante · queda en la auditoría")
              }
            >
              {pendiente ? "Guardando…" : "Sí, no lleva comprobante"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  // ── Pendiente: botón Facturar + ▾ ──
  if (est === "pendiente") {
    if (!vigente) return <span className="text-muted-foreground">—</span>;
    return (
      <div className="flex items-center gap-1.5">
        {puedeEscribir ? (
          <Button size="sm" className="h-7" onClick={() => setDialogo("facturar")}>
            Facturar
          </Button>
        ) : (
          <Badge variant="outline" className="text-[11px] text-amber-700">
            Pendiente
          </Badge>
        )}
        {menu(
          <>
            {item("Ya está facturada en ARCA…", "Cargar tipo, punto de venta y número", () => setDialogo("externa"))}
            {item("No lleva comprobante", "Se puede revertir después", () => setDialogo("sin"))}
          </>,
        )}
        {dialogos}
      </div>
    );
  }

  // ── Sin comprobante ──
  if (est === "sin_comprobante") {
    return (
      <div className="flex items-center gap-1.5">
        <div>
          <Badge variant="secondary" className="text-[11px] text-muted-foreground">
            Sin comprobante
          </Badge>
          {quien ? <div className="text-[11px] text-muted-foreground">marcó {quien}</div> : null}
        </div>
        {menu(
          <>
            {item("Volver a pendiente", 'Vuelve a aparecer "Facturar"', () =>
              accion(() => volverAPendiente(info.movimientoId), 'Vuelve a pendiente: ya aparece "Facturar"'),
            )}
            {item("Ya está facturada en ARCA…", "Cargar el comprobante emitido afuera", () => setDialogo("externa"))}
          </>,
        )}
        {dialogos}
      </div>
    );
  }

  if (!f) return <span className="text-muted-foreground">—</span>;
  const nro = numeroComprobante(f.tipo, f.puntoVenta, f.numero);
  const pill = (
    <Badge variant="outline" className="font-mono text-[11px] hover:bg-muted">
      {nro}
      {f.origen === "externa" ? " · ext." : ""}
      {f.conPdf ? " ↓" : ""}
    </Badge>
  );
  const pillConLink = f.conPdf ? (
    <a href={`/api/facturas/${f.id}/pdf`} className="inline-block">
      {pill}
    </a>
  ) : (
    pill
  );
  const reenviar = () =>
    startAccion(async () => {
      const res = await reenviarFactura(f.id);
      if (!res.ok) toast.error(res.error);
      else toast.success("Factura reenviada por mail.");
      refrescar();
    });

  // ── Facturada afuera ──
  if (est === "externa") {
    return (
      <div className="flex items-center gap-1.5">
        <div>
          {pillConLink}
          <div className="text-[11px] text-muted-foreground">
            {quien ? `cargó ${quien}` : "externa"}
            {f.enviada ? " · enviada" : ""}
          </div>
        </div>
        {menu(
          <>
            {item("Corregir número…", "Solo error de tipeo; queda en la auditoría", () => setDialogo("corregir"))}
            {f.conPdf
              ? item("Reenviar por mail", f.enviadoA ? `Última vez a ${f.enviadoA}` : "Manda el PDF adjunto", reenviar)
              : item("Reenviar por mail", "No: no tiene PDF adjunto")}
            {item("Facturar desde el sistema", "No: ya tiene factura, saldría doble")}
            {item("No lleva comprobante", "No: la factura existe")}
          </>,
        )}
        {dialogos}
      </div>
    );
  }

  // ── Facturada por el sistema: pill + estado de envío (adenda v1.3 §9.2) ──
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex flex-col gap-0.5">
        {pillConLink}
        {f.enviada ? (
          <span className="text-[11px] text-muted-foreground" title={f.enviadaEn ? fmtDateHora(f.enviadaEn) : undefined}>
            Enviada ✉ {f.enviadoA ?? ""}
          </span>
        ) : f.envioError?.includes("no tiene email") ? (
          <span className="text-[11px] text-destructive">
            Sin mail ·{" "}
            <Link href="/clientes" className="underline">
              cargar en Clientes
            </Link>
          </span>
        ) : (
          <button
            type="button"
            className="text-left text-[11px] text-destructive underline"
            disabled={pendiente || !puedeEscribir}
            onClick={reenviar}
            title={f.envioError ?? undefined}
          >
            {pendiente ? "Enviando…" : "Error de envío · reintentar"}
          </button>
        )}
      </div>
      {menu(
        <>
          {item("Reenviar por mail", f.enviadoA ? `Última vez a ${f.enviadoA}` : "Manda el PDF de la factura", reenviar)}
          {item("Facturar de nuevo", "No: ya tiene CAE. Se corrige con nota de crédito")}
          {item("No lleva comprobante", "No: la factura existe")}
        </>,
      )}
    </div>
  );
}
