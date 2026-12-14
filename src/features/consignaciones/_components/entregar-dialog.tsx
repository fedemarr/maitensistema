"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Campo, Elegir } from "@/components/gestion/primitives";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CONDICION_IVA_LABEL, type CondicionIva } from "@/features/clientes/schema";
import { EstadoLote } from "@/features/stock/panel";
import { hoyStock } from "@/features/stock/schema";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

import { entregarConsignacion } from "../actions";
import { sumarDiasIso } from "./util";

export type ProductoEntrega = {
  id: string;
  nombre: string;
  ppp: number;
  disponible: number;
  fefo: {
    lote: string;
    vence: string | null;
    estado: "vigente" | "proximo" | "urgente" | "vencido" | "pendiente";
    unidades: number;
  } | null;
};
export type ClienteAlta = {
  id: string;
  nombre: string;
  condicionIva: string;
  mail: string | null;
};

export function EntregarDialog({
  clienteId,
  clientes,
  productos,
  plazoDias,
  onClose,
  onDone,
}: {
  clienteId?: string;
  clientes: ClienteAlta[];
  productos: ProductoEntrega[];
  plazoDias: number;
  onClose: () => void;
  onDone: (remitoId: string | null) => void;
}) {
  const hoy = hoyStock();
  const [cli, setCli] = useState(clienteId ?? "");
  const [fecha, setFecha] = useState(hoy);
  const [plazo, setPlazo] = useState(sumarDiasIso(hoy, plazoDias));
  const [plazoTocado, setPlazoTocado] = useState(false);
  const [obs, setObs] = useState("");
  const [rows, setRows] = useState<{ productoId: string; cantidad: string }[]>([
    { productoId: productos.find((p) => p.disponible > 0)?.id ?? "", cantidad: "" },
  ]);
  const [pending, start] = useTransition();
  const fijo = clientes.find((c) => c.id === clienteId);

  const calc = rows.map((r) => {
    const p = productos.find((x) => x.id === r.productoId);
    const q = Number(r.cantidad.replace(/\D/g, "")) || 0;
    return { r, p, q, costo: p ? q * p.ppp : 0, falta: !!p && q > p.disponible };
  });
  const unidades = calc.reduce((a, c) => a + c.q, 0);
  const costo = calc.reduce((a, c) => a + c.costo, 0);

  function confirmar() {
    if (!cli) return toast.error("Falta el cliente.");
    if (!unidades) return toast.error("Falta la cantidad.");
    const sin = calc.find((c) => c.falta);
    if (sin) return toast.error(`Stock insuficiente de ${sin.p?.nombre}.`);
    if (plazo < fecha)
      return toast.error("El plazo para rendir no puede ser anterior a la entrega.");
    start(async () => {
      const r = await entregarConsignacion({
        clienteId: cli,
        fecha,
        rendirAntesDe: plazo,
        observaciones: obs,
        items: calc
          .filter((c) => c.q > 0)
          .map((c) => ({ productoId: c.r.productoId, cantidad: c.q })),
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Entrega registrada · remito generado.");
      onDone(r.remitoId);
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="text-xl">
            {fijo ? `Entregar más · ${fijo.nombre}` : "Nueva consignación"}
          </DialogTitle>
          <DialogDescription>
            Movimiento Consignación con plazo para rendir y remito. No es venta: no
            factura ni cobra; el stock sigue siendo propio. El lote lo asigna el
            sistema (el que vence antes).
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          <Campo label="Cliente *">
            <Elegir value={cli} onChange={(e) => setCli(e.target.value)} disabled={!!fijo}>
              <option value="">elegir…</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre} ·{" "}
                  {CONDICION_IVA_LABEL[c.condicionIva as CondicionIva] ?? c.condicionIva}
                </option>
              ))}
            </Elegir>
          </Campo>
          <Campo label="Fecha de entrega">
            <Input
              type="date"
              value={fecha}
              onChange={(e) => {
                setFecha(e.target.value);
                if (!plazoTocado && e.target.value)
                  setPlazo(sumarDiasIso(e.target.value, plazoDias));
              }}
            />
          </Campo>
          <Campo label={`Rendir antes de (${plazoDias} días por defecto)`}>
            <Input
              type="date"
              value={plazo}
              onChange={(e) => {
                setPlazo(e.target.value);
                setPlazoTocado(true);
              }}
            />
          </Campo>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[820px] text-sm [&_td]:p-2 [&_th]:p-2 [&_th]:text-left [&_th]:text-xs [&_th]:text-muted-foreground [&_tr]:border-b">
            <thead className="bg-muted/40">
              <tr>
                <th className="w-[36%]">Producto</th>
                <th>Lote asignado (FEFO)</th>
                <th>Vence</th>
                <th className="!text-right">Stock disp.</th>
                <th className="w-28">Cantidad</th>
                <th className="!text-right">Costo (PPP)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {calc.map((c, k) => (
                <tr key={k}>
                  <td>
                    <Elegir
                      value={c.r.productoId}
                      onChange={(e) =>
                        setRows((rs) =>
                          rs.map((x, i) => (i === k ? { ...x, productoId: e.target.value } : x)),
                        )
                      }
                    >
                      {productos.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nombre}
                        </option>
                      ))}
                    </Elegir>
                  </td>
                  <td>
                    {c.p?.fefo ? (
                      c.p.fefo.lote
                    ) : (
                      <span className="text-red-600">sin stock vigente</span>
                    )}
                    {c.p?.fefo && c.q > c.p.fefo.unidades && c.q <= c.p.disponible && (
                      <div className="text-xs text-muted-foreground">
                        y sigue con el lote siguiente
                      </div>
                    )}
                  </td>
                  <td>
                    {c.p?.fefo && (
                      <div className="flex items-center gap-2">
                        <span className="text-xs">{fmtDate(c.p.fefo.vence)}</span>
                        {c.p.fefo.estado !== "vigente" && (
                          <EstadoLote estado={c.p.fefo.estado} />
                        )}
                      </div>
                    )}
                  </td>
                  <td className="text-right tabular-nums">
                    {c.p ? `${fmtNumber(c.p.disponible)} u` : "—"}
                  </td>
                  <td>
                    <Input
                      inputMode="numeric"
                      placeholder="0"
                      value={c.r.cantidad}
                      className={`text-right ${c.falta ? "border-red-500" : ""}`}
                      onChange={(e) =>
                        setRows((rs) =>
                          rs.map((x, i) => (i === k ? { ...x, cantidad: e.target.value } : x)),
                        )
                      }
                    />
                  </td>
                  <td className="text-right tabular-nums">{c.q ? fmtMoney(c.costo) : "—"}</td>
                  <td>
                    {rows.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setRows((rs) => rs.filter((_, i) => i !== k))}
                      >
                        ✕
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setRows((rs) => [...rs, { productoId: productos[0]?.id ?? "", cantidad: "" }])
            }
          >
            + Producto
          </Button>
        </div>
        <Campo label="Observaciones (salen en el remito)">
          <Input
            value={obs}
            maxLength={500}
            placeholder="ej.: exhibidor de mostrador, 2 testers aparte"
            onChange={(e) => setObs(e.target.value)}
          />
        </Campo>
        <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-muted/40 px-3 py-2 text-sm">
          <span>
            <span className="text-muted-foreground">Unidades:</span> <b>{unidades}</b>
          </span>
          <span>
            <span className="text-muted-foreground">Valor a costo que sale del depósito:</span>{" "}
            <b>{fmtMoney(costo)}</b>
          </span>
          <span>
            <span className="text-muted-foreground">Asiento:</span> 1.1.5 Mercadería en
            consignación / 1.1.3 Mercadería en depósito
          </span>
        </div>
        <div className="flex gap-2">
          <Button disabled={pending} onClick={confirmar}>
            {pending ? "Guardando…" : "Confirmar entrega y generar remito"}
          </Button>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
