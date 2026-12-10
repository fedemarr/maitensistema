"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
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
import { fmtMoney } from "@/lib/format";
import {
  facturarMovimiento,
  previsualizarFactura,
  type BloqueoFactura,
  type PrevisualizacionFactura,
} from "../actions";
import { pad } from "../schema";

/**
 * Confirmación antes de emitir una factura real (adenda v1.3 §9.1 + v1.5 §3.2):
 * primero los controles previos (cliente, domicilio fiscal de un RI); si pasan,
 * muestra tipo, PV y número que va a tomar, cliente, ítems, totales y a qué mail
 * va. Es irreversible: solo se corrige con nota de crédito.
 *
 * Se usa con `trigger` (abre solo) o controlado con `open` / `onOpenChange`.
 */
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
  const [openLocal, setOpenLocal] = useState(false);
  const open = openProp ?? openLocal;
  const [cargando, startCarga] = useTransition();
  const [emitiendo, startEmitir] = useTransition();
  const [pre, setPre] = useState<PrevisualizacionFactura | null>(null);
  const [bloqueo, setBloqueo] = useState<BloqueoFactura | null>(null);

  function setOpen(o: boolean) {
    if (openProp === undefined) setOpenLocal(o);
    onOpenChange?.(o);
    if (!o) {
      setPre(null);
      setBloqueo(null);
    }
  }

  // Al abrirse (por el trigger o desde el menú ▾), pedir la previsualización.
  useEffect(() => {
    if (!open) return;
    startCarga(async () => {
      const res = await previsualizarFactura(movimientoId);
      if ("error" in res) setBloqueo(res);
      else setPre(res);
    });
  }, [open, movimientoId]);

  function confirmar() {
    startEmitir(async () => {
      const res = await facturarMovimiento(movimientoId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const base = `Factura ${res.tipoComprobante} N.º ${res.numero} emitida con CAE`;
      if (res.enviada) toast.success(`${base} · enviada por mail`);
      else toast.warning(`${base} · no se pudo enviar: ${res.envioError ?? "sin motivo"}`);
      setOpen(false);
      onEmitida?.();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger ? <div onClick={() => setOpen(true)}>{trigger}</div> : null}
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{bloqueo?.titulo ?? (bloqueo ? "No se puede facturar" : "Confirmar emisión")}</DialogTitle>
          {bloqueo ? null : (
            <DialogDescription>
              Vas a emitir una factura en ARCA. <b>Una vez emitida no se puede borrar ni editar</b>: solo se
              corrige con nota de crédito.
            </DialogDescription>
          )}
        </DialogHeader>

        {cargando ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : bloqueo ? (
          <p className="text-sm">{bloqueo.error}</p>
        ) : pre ? (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 rounded-md border bg-muted/30 px-3 py-2">
              <dt className="text-muted-foreground">Comprobante</dt>
              <dd>
                <b>Factura {pre.tipoComprobante}</b> · PV {pad(pre.puntoVenta, 5)} · nro{" "}
                {pre.proximoNumero ? pad(pre.proximoNumero, 8) : "— (lo asigna ARCA)"}
              </dd>
              <dt className="text-muted-foreground">Condición de venta</dt>
              <dd>{pre.condicionVenta}</dd>
              <dt className="text-muted-foreground">Cliente</dt>
              <dd>
                {pre.clienteNombre ?? "Consumidor final"}
                {pre.clienteCondicionIva
                  ? ` · ${CONDICION_IVA_LABEL[pre.clienteCondicionIva as CondicionIva] ?? pre.clienteCondicionIva}`
                  : ""}
                <span className="block text-xs text-muted-foreground">{pre.clienteDoc}</span>
              </dd>
            </dl>
            <ul className="space-y-1 rounded-md border p-2">
              {pre.items.map((it, i) => (
                <li key={i} className="flex justify-between text-xs">
                  <span>
                    {it.cantidad} × {it.producto} · {fmtMoney(it.precioUnit)}/u
                  </span>
                  <span className="tabular-nums">{fmtMoney(it.subtotal)}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-0.5 text-xs text-muted-foreground">
              {pre.tipoComprobante === "A" ? (
                <>
                  <div className="flex justify-between">
                    <span>Subtotal neto</span>
                    <span className="tabular-nums">{fmtMoney(pre.importeNeto)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>IVA 21%</span>
                    <span className="tabular-nums">{fmtMoney(pre.importeIva)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between">
                  <span>IVA contenido (Ley 27.743) · neto informado {fmtMoney(pre.importeNeto)}</span>
                  <span className="tabular-nums">{fmtMoney(pre.importeIva)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-medium text-foreground">
                <span>Total</span>
                <span className="tabular-nums">{fmtMoney(pre.importeTotal)}</span>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {pre.clienteEmail ? (
                <>
                  Se envía a <b>{pre.clienteEmail}</b>.
                </>
              ) : (
                <span className="text-destructive">
                  El cliente no tiene mail: la factura queda emitida como &ldquo;Sin mail&rdquo;.
                </span>
              )}
            </p>
            {pre.advertencias
              .filter((a) => !a.includes("no tiene email"))
              .map((a, i) => (
                <p key={i} className="text-xs text-destructive">
                  ⚠ {a}
                </p>
              ))}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={emitiendo}>
            {bloqueo ? "Cerrar" : "Volver"}
          </Button>
          {bloqueo?.clienteId ? (
            <Button render={<Link href={`/clientes/${bloqueo.clienteId}`} />}>Ir al cliente</Button>
          ) : bloqueo ? null : (
            <Button onClick={confirmar} disabled={!pre || !pre.puedeEmitir || emitiendo || cargando}>
              {emitiendo ? "Emitiendo…" : `Sí, emitir Factura ${pre?.tipoComprobante ?? ""}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
