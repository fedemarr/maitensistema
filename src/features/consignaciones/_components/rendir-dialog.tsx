"use client";

import { useMemo, useState, useTransition } from "react";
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
import {
  CamposExterna,
  erroresLocales,
  externaVacia,
  type DatosExterna,
} from "@/features/afip/_components/campos-externa";
import { subirPdfExterna } from "@/features/afip/_components/subir-pdf";
import { ALICUOTA_IVA, round2 } from "@/features/afip/importes";
import {
  avisoTipoExterna,
  tipoFacturaEsperado,
  type ComprobanteAlta,
} from "@/features/afip/schema";
import { CONDICION_IVA_LABEL, type CondicionIva } from "@/features/clientes/schema";
import { EstadoLote } from "@/features/stock/panel";
import { hoyStock } from "@/features/stock/schema";
import { fmtDate, fmtMoney } from "@/lib/format";

import { rendirConsignacion } from "../actions";
import {
  COBRO_RENDICION_LABEL,
  type ClienteConsignacion,
  type CobroRendicion,
} from "../schema";
import { sumarDiasIso } from "./util";

type Fila = {
  vendido: string;
  devuelto: string;
  apto: boolean;
  precio: string;
};

const entero = (s: string) => {
  const n = Number(s.replace(/\D/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const decimal = (s: string) => {
  const t = s.trim();
  if (!t) return 0;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : 0;
};

const COMPROBANTE_LABEL: Record<ComprobanteAlta, string> = {
  sistema: "Facturar desde el sistema (queda pendiente, se emite desde la lista)",
  externa: "Ya está facturada en ARCA (se carga el número)",
  sin_comprobante: "No lleva comprobante",
};

export function RendirDialog({
  cliente,
  plazoDias,
  puntoVentaSistema,
  onClose,
  onDone,
}: {
  cliente: ClienteConsignacion;
  plazoDias: number;
  puntoVentaSistema: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const hoy = hoyStock();
  const [filas, setFilas] = useState<Fila[]>(() =>
    cliente.lineas.map((l) => ({
      vendido: "",
      devuelto: "",
      apto: true,
      precio: l.precioLista != null ? String(l.precioLista) : "",
    })),
  );
  const [cobro, setCobro] = useState<CobroRendicion>("despues");
  const [comprobante, setComprobante] = useState<ComprobanteAlta>("sistema");
  const tipoEsperado = tipoFacturaEsperado(cliente.condicionIva);
  const [externa, setExterna] = useState<DatosExterna>(() =>
    externaVacia(tipoEsperado === "A" ? "A" : "B"),
  );
  const [confirmaTipo, setConfirmaTipo] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [pending, start] = useTransition();

  const set = (i: number, p: Partial<Fila>) =>
    setFilas((fs) => fs.map((f, k) => (k === i ? { ...f, ...p } : f)));

  const calc = useMemo(() => {
    const conIva = comprobante !== "sin_comprobante";
    const rows = cliente.lineas.map((l, i) => {
      const f = filas[i];
      const v = entero(f.vendido),
        d = entero(f.devuelto),
        precio = decimal(f.precio);
      const queda = l.pendientes - v - d;
      const subNeto = round2(v * precio);
      return {
        l,
        v,
        d,
        apto: f.apto,
        precio,
        queda,
        subNeto,
        sub: conIva ? round2(subNeto * (1 + ALICUOTA_IVA)) : subNeto,
      };
    });
    const neto = round2(rows.reduce((a, r) => a + r.subNeto, 0));
    const total = conIva ? round2(neto * (1 + ALICUOTA_IVA)) : neto;
    return {
      rows,
      vendido: rows.reduce((a, r) => a + r.v, 0),
      devuelto: rows.reduce((a, r) => a + r.d, 0),
      noApto: rows.reduce((a, r) => a + (r.apto ? 0 : r.d), 0),
      queda: rows.reduce((a, r) => a + Math.max(r.queda, 0), 0),
      neto,
      iva: round2(total - neto),
      total,
      cmv: round2(rows.reduce((a, r) => a + r.v * r.l.ppp, 0)),
      bajaNoApto: round2(
        rows.reduce((a, r) => a + (r.apto ? 0 : r.d * r.l.ppp), 0),
      ),
      excedido: rows.some((r) => r.queda < 0),
      sinPrecio: rows.some((r) => r.v > 0 && !(r.precio > 0)),
    };
  }, [cliente.lineas, filas, comprobante]);

  const avisoExterna =
    comprobante === "externa"
      ? avisoTipoExterna(externa.tipoComprobante, cliente.condicionIva, cliente.cliente)
      : null;
  const nuevoPlazo = sumarDiasIso(hoy, plazoDias);
  const saleComo =
    comprobante === "sin_comprobante"
      ? "venta sin comprobante"
      : comprobante === "externa"
        ? `Factura ${externa.tipoComprobante} externa`
        : `Factura ${tipoEsperado} (pendiente de emitir)`;

  function validar(): string | null {
    if (calc.excedido)
      return "Hay renglones con más vendido + devuelto que lo pendiente.";
    if (calc.sinPrecio) return "Falta el precio en un renglón vendido.";
    if (comprobante === "externa") {
      if (!calc.vendido) return "No hay vendidos para facturar.";
      const e = erroresLocales(externa);
      if (e.length) return e[0];
      if (avisoExterna && !confirmaTipo)
        return `${avisoExterna} Si es así, marcá "Es correcto igual".`;
    }
    return null;
  }

  function confirmar() {
    start(async () => {
      let pdfPath: string | null = null;
      if (comprobante === "externa" && externa.pdf) {
        try {
          pdfPath = await subirPdfExterna(externa.pdf);
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "No se pudo subir el PDF.");
          return;
        }
      }
      const r = await rendirConsignacion({
        clienteId: cliente.clienteId,
        fecha: hoy,
        cobro,
        comprobante,
        externa:
          comprobante === "externa"
            ? {
                tipoComprobante: externa.tipoComprobante,
                puntoVenta: externa.puntoVenta.trim(),
                numero: externa.numero.trim(),
                fechaEmision: externa.fechaEmision,
                confirmaTipo,
                pdfPath,
              }
            : undefined,
        lineas: calc.rows.map((r) => ({
          consignacionId: r.l.id,
          vendido: r.v,
          devuelto: r.d,
          apto: r.apto,
          precioNeto: r.precio,
        })),
      });
      if (!r.ok) {
        toast.error(r.error);
        setConfirmando(false);
        return;
      }
      toast.success(
        `Rendición de ${cliente.cliente} confirmada` +
          (calc.vendido
            ? ` · venta por ${fmtMoney(r.total)}${comprobante === "sistema" ? " (pendiente de facturar)" : ""}`
            : "") +
          (calc.devuelto ? " · devolución registrada" : ""),
      );
      onDone();
    });
  }

  const cuentaDeudor =
    cobro === "efectivo" ? "1.1.1 Caja (recibo a cuenta)" : `1.1.4 Deudores por ventas · ${cliente.cliente}`;

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle className="text-xl">Rendir · {cliente.cliente}</DialogTitle>
          <DialogDescription>
            {CONDICION_IVA_LABEL[(cliente.condicionIva ?? "consumidor_final") as CondicionIva] ??
              cliente.condicionIva}
          </DialogDescription>
        </DialogHeader>

        {!confirmando ? (
          <>
            <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
              ℹ️ Lo que se cuenta en la visita, renglón por renglón: cuánto{" "}
              <b>vendió</b>, cuánto <b>devuelve</b> y cuánto <b>queda</b>. Al
              confirmar se crea <b>una venta desde consignación</b> con todos los
              vendidos (hasta que no haya comprobante no hay deuda ni asiento) y{" "}
              <b>una devolución</b>; lo que vuelve <b>no apto</b> es una baja. El
              precio se carga <b>neto (sin IVA)</b>.
            </p>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[1050px] text-sm [&_td]:p-2 [&_th]:p-2 [&_th]:text-left [&_th]:text-xs [&_th]:text-muted-foreground [&_tr]:border-b">
                <thead className="bg-muted/40">
                  <tr>
                    <th>Producto · lote</th>
                    <th>Vence el lote</th>
                    <th className="!text-right">Pendiente</th>
                    <th className="w-24">Vendido</th>
                    <th className="w-24">Devuelto</th>
                    <th className="w-48">Estado de lo devuelto</th>
                    <th className="!text-right">Queda</th>
                    <th className="w-32">Precio neto / u</th>
                    <th className="!text-right">Con IVA / u</th>
                    <th className="!text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.rows.map((r, i) => (
                    <tr key={r.l.id}>
                      <td>
                        {r.l.producto}
                        <div className="text-xs text-muted-foreground">{r.l.lote}</div>
                      </td>
                      <td>
                        <div className="text-xs">{fmtDate(r.l.venceLote)}</div>
                        {r.l.estadoLote !== "vigente" && (
                          <EstadoLote estado={r.l.estadoLote} />
                        )}
                      </td>
                      <td className="text-right tabular-nums">{r.l.pendientes}</td>
                      <td>
                        <Input
                          inputMode="numeric"
                          placeholder="0"
                          value={filas[i].vendido}
                          onChange={(e) => set(i, { vendido: e.target.value })}
                          className="text-right"
                        />
                      </td>
                      <td>
                        <Input
                          inputMode="numeric"
                          placeholder="0"
                          value={filas[i].devuelto}
                          onChange={(e) => set(i, { devuelto: e.target.value })}
                          className="text-right"
                        />
                      </td>
                      <td>
                        {r.d > 0 ? (
                          <Elegir
                            value={filas[i].apto ? "si" : "no"}
                            onChange={(e) => set(i, { apto: e.target.value === "si" })}
                          >
                            <option value="si">Apto · vuelve al depósito</option>
                            <option value="no">No apto · baja (roto / vencido)</option>
                          </Elegir>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td
                        className={`text-right font-semibold tabular-nums ${r.queda < 0 ? "text-red-600" : ""}`}
                      >
                        {r.queda < 0 ? `⛔ ${r.queda}` : r.queda}
                      </td>
                      <td>
                        <Input
                          inputMode="decimal"
                          value={filas[i].precio}
                          disabled={!r.v}
                          onChange={(e) => set(i, { precio: e.target.value })}
                          className="text-right"
                        />
                      </td>
                      <td className="text-right tabular-nums text-muted-foreground">
                        {fmtMoney(r.precio * (1 + ALICUOTA_IVA))}
                      </td>
                      <td className="text-right font-semibold tabular-nums">
                        {r.v ? fmtMoney(r.sub) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-muted/40 px-3 py-2 text-sm">
              <span>
                <span className="text-muted-foreground">Vendido:</span>{" "}
                <b>{calc.vendido} u</b> · neto {fmtMoney(calc.neto)}
                {comprobante !== "sin_comprobante" && <> · IVA {fmtMoney(calc.iva)}</>} ·{" "}
                <b>total {fmtMoney(calc.total)}</b>
              </span>
              <span>
                <span className="text-muted-foreground">Devuelto:</span>{" "}
                <b>{calc.devuelto} u</b>
                {calc.noApto > 0 && (
                  <span className="text-red-600"> ({calc.noApto} no apto)</span>
                )}
              </span>
              <span>
                <span className="text-muted-foreground">Queda en el cliente:</span>{" "}
                <b>{calc.queda} u</b> · nuevo plazo {fmtDate(nuevoPlazo)}
              </span>
              <span>
                <span className="text-muted-foreground">Sale como:</span> <b>{saleComo}</b>
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Campo label="Cobro de lo vendido">
                <Elegir
                  value={cobro}
                  onChange={(e) => setCobro(e.target.value as CobroRendicion)}
                >
                  <option value="despues">
                    {COBRO_RENDICION_LABEL.despues} · la deuda nace con la factura
                  </option>
                  <option value="efectivo">
                    {COBRO_RENDICION_LABEL.efectivo} → recibo a cuenta por Caja
                  </option>
                  <option value="transferencia">
                    {COBRO_RENDICION_LABEL.transferencia} → se cruza con el banco
                  </option>
                </Elegir>
              </Campo>
              <Campo label="Comprobante">
                <Elegir
                  value={comprobante}
                  onChange={(e) => setComprobante(e.target.value as ComprobanteAlta)}
                >
                  {(Object.keys(COMPROBANTE_LABEL) as ComprobanteAlta[]).map((k) => (
                    <option key={k} value={k}>
                      {COMPROBANTE_LABEL[k]}
                    </option>
                  ))}
                </Elegir>
              </Campo>
            </div>
            {comprobante === "externa" && (
              <>
                <CamposExterna
                  datos={externa}
                  onChange={setExterna}
                  puntoVentaSistema={puntoVentaSistema}
                />
                {avisoExterna && (
                  <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={confirmaTipo}
                      onChange={(e) => setConfirmaTipo(e.target.checked)}
                    />
                    <span>
                      ⚠️ {avisoExterna} <b>Es correcto igual</b>
                    </span>
                  </label>
                )}
              </>
            )}
            {cobro === "efectivo" && calc.total > 0 && (
              <p className="text-xs text-muted-foreground">
                Entra {fmtMoney(calc.total)} a Caja como <b>pago a cuenta</b>; se
                imputa solo a la factura cuando se emita.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => {
                  const e = validar();
                  if (e) toast.error(e);
                  else setConfirmando(true);
                }}
              >
                Confirmar rendición
              </Button>
              <Button variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <span className="text-xs text-muted-foreground">
                Si no se vendió ni devolvió nada, la visita queda registrada igual
                y renueva el plazo.
              </span>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-sm">Se van a generar:</p>
            <ul className="space-y-1.5 text-sm">
              {calc.vendido > 0 && (
                <li>
                  <b>Venta desde consignación</b> ·{" "}
                  {calc.rows
                    .filter((r) => r.v)
                    .map((r) => `${r.v} × ${r.l.producto}`)
                    .join(", ")}{" "}
                  · <b>{fmtMoney(calc.total)}</b> ·{" "}
                  {comprobante === "sistema"
                    ? "pendiente de facturar"
                    : comprobante === "externa"
                      ? `Factura ${externa.tipoComprobante} ${externa.puntoVenta}-${externa.numero}`
                      : "sin comprobante"}{" "}
                  ·{" "}
                  {cobro === "efectivo"
                    ? "cobro a cuenta (recibo por Caja)"
                    : "se cobra después"}
                </li>
              )}
              {calc.devuelto > 0 && (
                <li>
                  <b>Devolución de consignación</b> ·{" "}
                  {calc.rows
                    .filter((r) => r.d)
                    .map((r) => `${r.d} × ${r.l.producto}${r.apto ? "" : " (no apto → baja)"}`)
                    .join(", ")}{" "}
                  · vuelve al mismo lote
                </li>
              )}
              {!calc.vendido && !calc.devuelto && (
                <li>
                  <b>Sin cambios</b> · queda registrada la visita y se renueva el plazo
                </li>
              )}
              {calc.queda > 0 && (
                <li>
                  <b>Nuevo plazo</b> · {fmtDate(nuevoPlazo)} para lo que queda ({calc.queda} u)
                </li>
              )}
            </ul>
            {(calc.vendido > 0 || calc.noApto > 0) && (
              <div className="rounded-lg border p-3">
                <p className="mb-2 text-sm font-semibold">
                  Asiento{" "}
                  <span className="font-normal text-muted-foreground">
                    {comprobante === "sistema"
                      ? "· la venta se asienta al facturar; acá se muestra qué va a pasar"
                      : ""}
                  </span>
                </p>
                <table className="w-full text-sm [&_td]:py-1">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left">Cuenta</th>
                      <th className="text-right">Debe</th>
                      <th className="text-right">Haber</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calc.vendido > 0 && (
                      <>
                        <tr>
                          <td>{cuentaDeudor}</td>
                          <td className="text-right">{fmtMoney(calc.total)}</td>
                          <td />
                        </tr>
                        <tr>
                          <td>4.1.1 Ventas</td>
                          <td />
                          <td className="text-right">{fmtMoney(calc.neto)}</td>
                        </tr>
                        {comprobante !== "sin_comprobante" && (
                          <tr>
                            <td>2.1.2 IVA débito fiscal</td>
                            <td />
                            <td className="text-right">{fmtMoney(calc.iva)}</td>
                          </tr>
                        )}
                        <tr>
                          <td>5.1.1 Costo de mercadería vendida</td>
                          <td className="text-right">{fmtMoney(calc.cmv)}</td>
                          <td />
                        </tr>
                        <tr>
                          <td>1.1.5 Mercadería en consignación</td>
                          <td />
                          <td className="text-right">{fmtMoney(calc.cmv)}</td>
                        </tr>
                      </>
                    )}
                    {calc.noApto > 0 && (
                      <>
                        <tr>
                          <td>5.1.8 Faltantes y bajas de inventario (no apto)</td>
                          <td className="text-right">{fmtMoney(calc.bajaNoApto)}</td>
                          <td />
                        </tr>
                        <tr>
                          <td>1.1.5 Mercadería en consignación</td>
                          <td />
                          <td className="text-right">{fmtMoney(calc.bajaNoApto)}</td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
                <p className="mt-1 text-xs text-muted-foreground">
                  Lo devuelto apto pasa de 1.1.5 a 1.1.3 (depósito), sin resultado.
                </p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={pending} onClick={() => setConfirmando(false)}>
                Volver
              </Button>
              <Button disabled={pending} onClick={confirmar}>
                {pending ? "Guardando…" : "Sí, confirmar"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
