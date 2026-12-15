"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { toast } from "sonner";

import { Campo, Elegir, Tarjeta } from "@/components/gestion/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CONDICION_IVA_LABEL, type CondicionIva } from "@/features/clientes/schema";
import { EstadoLote } from "@/features/stock/panel";
import { hoyStock } from "@/features/stock/schema";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

import { guardarConfigConsignacion } from "./actions";
import {
  EntregarDialog,
  type ClienteAlta,
  type ProductoEntrega,
} from "./_components/entregar-dialog";
import { RemitoDialog } from "./_components/remito-dialog";
import { RendirDialog } from "./_components/rendir-dialog";
import {
  diasHasta,
  ESTADO_CLIENTE_LABEL,
  type ClienteConsignacion,
  type EventoHistorial,
} from "./schema";

type Config = {
  plazoDias: number;
  avisoDias: number;
  remitoTipo: "X" | "R";
  remitoLeyenda: string;
};

const POR_VENCER = ["proximo", "urgente", "vencido"];
const claseTabla =
  "w-full text-left text-sm [&_th]:p-2.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_td]:p-2.5 [&_tr]:border-b";

export function ConsignacionesPanel({
  clientes,
  config,
  umbrales,
  historial,
  clientesAlta,
  productos,
  puntoVentaSistema,
  editable,
  admin,
}: {
  clientes: ClienteConsignacion[];
  config: Config;
  umbrales: { amarillo: number; rojo: number };
  historial: EventoHistorial[];
  clientesAlta: ClienteAlta[];
  productos: ProductoEntrega[];
  puntoVentaSistema: number;
  editable: boolean;
  admin: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const hoy = hoyStock();
  const [tab, setTab] = useState<"cli" | "hist" | "conf">(() => {
    const t = params.get("tab");
    return t === "hist" || t === "conf" ? t : "cli";
  });
  const [filtro, setFiltro] = useState<"todas" | "rendir" | "lote">("todas");
  const [q, setQ] = useState("");
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({});
  // Adenda v1.14: Inicio → "Rendir con <cliente>" llega con ?rendir=clienteId.
  const [rindiendo, setRindiendo] = useState<ClienteConsignacion | null>(() => {
    const c = params.get("rendir");
    return (editable && clientes.find((x) => x.clienteId === c)) || null;
  });
  // Adenda v1.13: la conversión de un prospecto "fue una consignación" llega con ?entregar=clienteId.
  const [entregando, setEntregando] = useState<{ clienteId?: string } | null>(() => {
    const c = params.get("entregar");
    return c && editable ? { clienteId: c } : null;
  });
  const [remito, setRemito] = useState<{ id: string; mail: string | null } | null>(null);

  const lineas = clientes.flatMap((c) => c.lineas);
  const unidades = lineas.reduce((a, l) => a + l.pendientes, 0);
  const valor = clientes.reduce((a, c) => a + c.valorCosto, 0);
  const vencidos = clientes.filter((c) => c.estado === "para_rendir");
  const pronto = clientes.filter((c) => c.estado === "rendir_pronto");
  const lotesVencer = clientes.flatMap((c) =>
    c.lineas
      .filter((l) => POR_VENCER.includes(l.estadoLote))
      .map((l) => ({ ...l, cliente: c.cliente })),
  );

  const lista = clientes
    .filter((c) => !q || c.cliente.toLowerCase().includes(q.trim().toLowerCase()))
    .filter((c) =>
      filtro === "rendir"
        ? c.estado !== "al_dia"
        : filtro === "lote"
          ? c.lotesPorVencer > 0
          : true,
    );

  const kpis = [
    {
      k: "Clientes con mercadería",
      v: String(clientes.length),
      d: `${lineas.length} líneas abiertas`,
    },
    { k: "Unidades afuera", v: fmtNumber(unidades), d: "siguen siendo stock propio" },
    { k: "Valor a costo afuera", v: fmtMoney(valor), d: "pendientes × PPP" },
    {
      k: "Para rendir",
      v: String(vencidos.length + pronto.length),
      d: `${vencidos.length} con plazo vencido · ${pronto.length} por vencer`,
    },
    {
      k: "Lotes por vencer afuera",
      v: `${fmtNumber(lotesVencer.reduce((a, l) => a + l.pendientes, 0))} u`,
      d: `${lotesVencer.length} línea${lotesVencer.length === 1 ? "" : "s"} · retirar o vender primero`,
    },
  ];

  const mailDe = (clienteId: string) =>
    clientesAlta.find((c) => c.id === clienteId)?.mail ?? null;

  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Consignaciones</h1>
          <p className="text-sm text-muted-foreground">
            Mercadería dejada en clientes que se cobra cuando venden. Sigue siendo
            stock propio hasta que se rinde.
          </p>
        </div>
        {editable && (
          <Button onClick={() => setEntregando({})}>Nueva consignación</Button>
        )}
      </div>

      <div className="flex gap-1 border-b" role="tablist">
        {(
          [
            ["cli", "Por cliente"],
            ["hist", "Historial"],
            ["conf", "Configuración"],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground"}`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === "cli" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {kpis.map((t) => (
              <div key={t.k} className="rounded-xl border bg-card p-4">
                <p className="text-[11px] uppercase text-muted-foreground">{t.k}</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">{t.v}</p>
                <p className="text-xs text-muted-foreground">{t.d}</p>
              </div>
            ))}
          </div>

          {vencidos.length > 0 && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
              ⛔ <b>Plazo vencido:</b>{" "}
              {vencidos
                .map((c) => `${c.cliente} (desde el ${fmtDate(c.plazoMasProximo)})`)
                .join(" · ")}
              . Hay que pasar a rendir. Este aviso también está en Inicio.
            </div>
          )}
          {lotesVencer.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              ⚠️ <b>Lotes por vencer en clientes:</b>{" "}
              {lotesVencer
                .map(
                  (l) =>
                    `${l.cliente} · ${l.producto} ${l.lote} (vence ${fmtDate(l.venceLote)}, ${l.pendientes} u)`,
                )
                .join(" · ")}
              . Conviene retirarlos o venderlos antes.
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Elegir
                className="w-auto"
                value={filtro}
                onChange={(e) => setFiltro(e.target.value as typeof filtro)}
              >
                <option value="todas">Todos los clientes con mercadería afuera</option>
                <option value="rendir">Para rendir (plazo vencido o por vencer)</option>
                <option value="lote">Con lotes por vencer</option>
              </Elegir>
              <Input
                className="w-56"
                placeholder="Buscar cliente"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <span className="text-xs text-muted-foreground">
              {lista.length} de {clientes.length} clientes
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className={`${claseTabla} min-w-[1150px]`}>
              <thead className="bg-muted/40">
                <tr>
                  <th className="w-6" />
                  <th>Cliente</th>
                  <th>Cond. IVA</th>
                  <th className="!text-right">Productos</th>
                  <th className="!text-right">Unidades afuera</th>
                  <th className="!text-right">Valor a costo</th>
                  <th className="!text-right">% Vendido</th>
                  <th>Última entrega</th>
                  <th>Rendir antes de</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((c) => {
                  const d = diasHasta(c.plazoMasProximo, hoy);
                  const abierto = abiertos[c.clienteId];
                  return (
                    <Fragment key={c.clienteId}>
                      <tr
                        className={`cursor-pointer hover:bg-muted/20 ${c.estado === "para_rendir" ? "bg-red-50/60 dark:bg-red-950/20" : c.estado === "rendir_pronto" ? "bg-amber-50/60 dark:bg-amber-950/20" : ""}`}
                        onClick={() =>
                          setAbiertos((a) => ({ ...a, [c.clienteId]: !a[c.clienteId] }))
                        }
                      >
                        <td className="text-muted-foreground">{abierto ? "▾" : "▸"}</td>
                        <td>
                          <Link
                            href={`/clientes/${c.clienteId}`}
                            className="font-semibold hover:underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {c.cliente}
                          </Link>
                          {!c.mail && (
                            <div className="text-xs text-muted-foreground">sin mail</div>
                          )}
                        </td>
                        <td className="text-xs">
                          {CONDICION_IVA_LABEL[c.condicionIva as CondicionIva] ?? c.condicionIva ?? "—"}
                          <br />
                          <span className="text-muted-foreground">
                            {c.condicionPago === "cuenta_corriente"
                              ? "Cuenta corriente"
                              : c.condicionPago
                                ? "Contado"
                                : ""}
                          </span>
                        </td>
                        <td className="text-right tabular-nums">{c.productos}</td>
                        <td className="text-right font-semibold tabular-nums">
                          {fmtNumber(c.unidades)}
                        </td>
                        <td className="text-right tabular-nums">{fmtMoney(c.valorCosto)}</td>
                        <td className="text-right tabular-nums">
                          {c.pctVendido == null ? "—" : `${c.pctVendido} %`}
                        </td>
                        <td>{fmtDate(c.ultimaEntrega)}</td>
                        <td>
                          {fmtDate(c.plazoMasProximo)}
                          <div className="text-xs text-muted-foreground">
                            {d < 0 ? `hace ${-d} d` : d === 0 ? "hoy" : `en ${d} d`}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold ${c.estado === "para_rendir" ? "bg-red-100 text-red-800" : c.estado === "rendir_pronto" ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800"}`}
                          >
                            {ESTADO_CLIENTE_LABEL[c.estado]}
                          </span>
                        </td>
                        <td className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          {editable && (
                            <div className="flex gap-1.5">
                              <Button size="sm" onClick={() => setRindiendo(c)}>
                                Rendir
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setEntregando({ clienteId: c.clienteId })}
                              >
                                Entregar más
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                      {abierto && (
                        <tr>
                          <td />
                          <td colSpan={10} className="bg-muted/20">
                            <table className={claseTabla}>
                              <thead>
                                <tr>
                                  <th>Producto</th>
                                  <th>Lote</th>
                                  <th>Vence el lote</th>
                                  <th>Entregado el</th>
                                  <th>Remito</th>
                                  <th className="!text-right">Entreg.</th>
                                  <th className="!text-right">Vend.</th>
                                  <th className="!text-right">Devu.</th>
                                  <th className="!text-right">Pendiente</th>
                                  <th>Rendir antes de</th>
                                </tr>
                              </thead>
                              <tbody>
                                {c.lineas.map((l) => (
                                  <tr key={l.id}>
                                    <td>{l.producto}</td>
                                    <td>{l.lote}</td>
                                    <td>
                                      <div className="flex items-center gap-2">
                                        <span>{fmtDate(l.venceLote)}</span>
                                        {l.estadoLote !== "vigente" && (
                                          <EstadoLote estado={l.estadoLote} />
                                        )}
                                      </div>
                                    </td>
                                    <td>{fmtDate(l.fecha)}</td>
                                    <td>
                                      {l.remitoId ? (
                                        <button
                                          className="text-primary underline-offset-2 hover:underline"
                                          onClick={() =>
                                            setRemito({ id: l.remitoId!, mail: c.mail })
                                          }
                                        >
                                          {l.remito}
                                        </button>
                                      ) : (
                                        <span className="text-muted-foreground">—</span>
                                      )}
                                    </td>
                                    <td className="text-right tabular-nums">{l.entregadas}</td>
                                    <td className="text-right tabular-nums">{l.vendidas || "—"}</td>
                                    <td className="text-right tabular-nums">{l.devueltas || "—"}</td>
                                    <td className="text-right font-semibold tabular-nums">
                                      {l.pendientes}
                                    </td>
                                    <td>{fmtDate(l.rendirAntesDe)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {!lista.length && (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-muted-foreground">
                      Ningún cliente con mercadería afuera para ese filtro.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Lote próximo a vencer: {umbrales.amarillo} días · urgente: {umbrales.rojo} días
            (umbrales de Stock). Pendiente = entregado − vendido − devuelto. % Vendido =
            vendido ÷ entregado (últimos 6 meses).
          </p>
        </>
      )}

      {tab === "hist" && (
        <>
          <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
            🧭 Todo queda como movimientos. Una <b>entrega</b> es un movimiento
            Consignación (con su remito); una <b>rendición</b> genera una venta desde
            consignación (la deuda y el asiento nacen con el comprobante; si cobró en
            la visita, recibo a cuenta) y una devolución; lo que vuelve <b>no apto</b>{" "}
            es una baja (5.1.8).
          </p>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className={`${claseTabla} min-w-[1100px]`}>
              <thead className="bg-muted/40">
                <tr>
                  <th>Fecha</th>
                  <th>Tipo</th>
                  <th>Cliente</th>
                  <th>Detalle</th>
                  <th className="!text-right">Unidades</th>
                  <th className="!text-right">Venta</th>
                  <th>Documentos</th>
                  <th>Quién</th>
                </tr>
              </thead>
              <tbody>
                {historial.map((h) => (
                  <tr key={`${h.tipo}-${h.id}`} className="align-top">
                    <td className="whitespace-nowrap">{fmtDate(h.fecha)}</td>
                    <td>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${h.tipo === "Entrega" ? "bg-sky-100 text-sky-800" : "bg-green-100 text-green-800"}`}
                      >
                        {h.tipo}
                      </span>
                    </td>
                    <td>{h.cliente}</td>
                    <td className="max-w-[420px] text-xs">{h.detalle}</td>
                    <td className="text-right tabular-nums">{h.unidades}</td>
                    <td className="text-right tabular-nums">
                      {h.importe ? fmtMoney(h.importe) : "—"}
                    </td>
                    <td className="text-xs">
                      {h.documentos.map((d, i) => (
                        <div key={i}>
                          {d.href ? (
                            d.href.startsWith("/api/") ? (
                              <a href={d.href} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                                {d.label}
                              </a>
                            ) : (
                              <Link href={d.href} className="text-primary hover:underline">
                                {d.label}
                              </Link>
                            )
                          ) : (
                            d.label
                          )}
                        </div>
                      ))}
                    </td>
                    <td className="text-xs">{h.quien ?? "—"}</td>
                  </tr>
                ))}
                {!historial.length && (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-muted-foreground">
                      Todavía no hay entregas ni rendiciones.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "conf" && (
        <ConfiguracionConsignacion config={config} umbrales={umbrales} admin={admin} />
      )}

      {rindiendo && (
        <RendirDialog
          cliente={rindiendo}
          plazoDias={config.plazoDias}
          puntoVentaSistema={puntoVentaSistema}
          onClose={() => setRindiendo(null)}
          onDone={() => {
            setRindiendo(null);
            setTab("hist");
            router.refresh();
          }}
        />
      )}
      {entregando && (
        <EntregarDialog
          clienteId={entregando.clienteId}
          clientes={clientesAlta}
          productos={productos}
          plazoDias={config.plazoDias}
          onClose={() => setEntregando(null)}
          onDone={(remitoId) => {
            const cid = entregando.clienteId;
            setEntregando(null);
            setTab("cli");
            if (cid) setAbiertos((a) => ({ ...a, [cid]: true }));
            router.refresh();
            if (remitoId) setRemito({ id: remitoId, mail: cid ? mailDe(cid) : null });
          }}
        />
      )}
      {remito && (
        <RemitoDialog remitoId={remito.id} mail={remito.mail} onClose={() => setRemito(null)} />
      )}
    </div>
  );
}

function ConfiguracionConsignacion({
  config,
  umbrales,
  admin,
}: {
  config: Config;
  umbrales: { amarillo: number; rojo: number };
  admin: boolean;
}) {
  const router = useRouter();
  const [c, setC] = useState({
    plazoDias: String(config.plazoDias),
    avisoDias: String(config.avisoDias),
    remitoTipo: config.remitoTipo,
    remitoLeyenda: config.remitoLeyenda,
  });
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Tarjeta>
        <h2 className="mb-3 font-semibold">Plazos y avisos</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Plazo por defecto para rendir · días">
            <Input
              inputMode="numeric"
              disabled={!admin}
              value={c.plazoDias}
              onChange={(e) => setC({ ...c, plazoDias: e.target.value })}
            />
          </Campo>
          <Campo label="Aviso en Inicio · días antes del plazo">
            <Input
              inputMode="numeric"
              disabled={!admin}
              value={c.avisoDias}
              onChange={(e) => setC({ ...c, avisoDias: e.target.value })}
            />
          </Campo>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Si el plazo venció y hay pendientes: se marca &quot;Para rendir&quot; en rojo y se
          avisa en Inicio (no bloquea nada). Lotes por vencer en un cliente: se avisa con
          los umbrales de Stock ({umbrales.amarillo} / {umbrales.rojo} días).
        </p>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-3 font-semibold">Remito</h2>
        <div className="grid gap-3">
          <Campo label="Tipo de remito">
            <Elegir
              disabled={!admin}
              value={c.remitoTipo}
              onChange={(e) => setC({ ...c, remitoTipo: e.target.value as "X" | "R" })}
            >
              <option value="X">Remito X (interno, sin valor fiscal) · a confirmar con la contadora</option>
              <option value="R">Remito R</option>
            </Elegir>
          </Campo>
          <Campo label="Leyenda ({fecha} = rendir antes de)">
            <Input
              disabled={!admin}
              value={c.remitoLeyenda}
              onChange={(e) => setC({ ...c, remitoLeyenda: e.target.value })}
            />
          </Campo>
          <p className="text-xs text-muted-foreground">
            Numeración correlativa con el punto de venta del sistema (ej. 0003-00000012).
            Se genera al confirmar cada entrega, en PDF, para que el cliente firme.
          </p>
        </div>
      </Tarjeta>
      <Tarjeta className="lg:col-span-2">
        <h2 className="mb-3 font-semibold">Contabilidad</h2>
        <table className={claseTabla}>
          <thead>
            <tr>
              <th>Evento</th>
              <th>Debe</th>
              <th>Haber</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Entrega en consignación</td>
              <td>1.1.5 Mercadería en consignación (a PPP)</td>
              <td>1.1.3 Mercadería en depósito</td>
            </tr>
            <tr>
              <td>Rendición · vendido (al facturar o marcar sin comprobante)</td>
              <td>1.1.4 Deudores por ventas · 5.1.1 Costo de mercadería vendida</td>
              <td>4.1.1 Ventas · 2.1.2 IVA débito · 1.1.5 Mercadería en consignación</td>
            </tr>
            <tr>
              <td>Rendición · cobró en la visita (antes de la factura)</td>
              <td>1.1.1 Caja</td>
              <td>Pago a cuenta del cliente (se imputa a la factura cuando sale)</td>
            </tr>
            <tr>
              <td>Rendición · devuelto apto</td>
              <td>1.1.3 Mercadería en depósito</td>
              <td>1.1.5 Mercadería en consignación</td>
            </tr>
            <tr>
              <td>Rendición · devuelto no apto (roto, vencido)</td>
              <td>5.1.8 Faltantes y bajas de inventario</td>
              <td>1.1.5 Mercadería en consignación</td>
            </tr>
          </tbody>
        </table>
      </Tarjeta>
      {admin && (
        <div className="lg:col-span-2">
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await guardarConfigConsignacion({
                  plazoDias: Number(c.plazoDias),
                  avisoDias: Number(c.avisoDias),
                  remitoTipo: c.remitoTipo,
                  remitoLeyenda: c.remitoLeyenda,
                });
                if (r.ok) {
                  toast.success("Configuración guardada.");
                  router.refresh();
                } else toast.error(r.error);
              })
            }
          >
            {pending ? "Guardando…" : "Guardar configuración"}
          </Button>
        </div>
      )}
    </div>
  );
}
