"use client";
import Link from "next/link";
import { Fragment, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Campo, Elegir, Tarjeta } from "@/components/gestion/primitives";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import type {
  StockProducto,
  ConteoVista,
  configStock,
  consistenciaStock,
} from "./queries";
import { ESTADO_LOTE, hoyStock, type ConteoInput } from "./schema";
import type { motivosAjuste } from "@/db/schema";
import * as actions from "./actions";
import { AlertasStock } from "./alertas";
import { ConteoDialog } from "./conteo-dialog";
import { ConfiguracionPanel } from "./configuracion-panel";

export const TIPOS_CONTEO: Record<string, string> = {
  DEPOSITO: "Conteo de depósito",
  PRODUCTO: "Conteo de un producto",
  LOTE: "Ajuste de un lote",
  BAJA_VENCIMIENTO: "Baja por vencimiento",
  APERTURA: "Apertura de stock",
};
export const claseTabla =
  "w-full min-w-[900px] text-left text-sm [&_th]:p-3 [&_th]:text-xs [&_th]:text-muted-foreground [&_td]:p-3 [&_tr]:border-b";
export function EstadoLote({ estado }: { estado: keyof typeof ESTADO_LOTE }) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold ${estado === "vencido" ? "bg-stone-200 text-stone-800" : estado === "urgente" ? "bg-red-100 text-red-800" : estado === "proximo" ? "bg-amber-100 text-amber-800" : estado === "vigente" ? "bg-green-100 text-green-800" : "bg-muted text-muted-foreground"}`}
    >
      ● {ESTADO_LOTE[estado]}
    </span>
  );
}
type Props = {
  productos: StockProducto[];
  config: Awaited<ReturnType<typeof configStock>>;
  historial: ConteoVista[];
  motivos: (typeof motivosAjuste.$inferSelect)[];
  consistencia: Awaited<ReturnType<typeof consistenciaStock>>[number][];
  usuario: string;
  usuarioId: string;
  editable: boolean;
  admin: boolean;
};
export function StockPanel({
  productos: ps,
  config,
  historial,
  motivos,
  consistencia,
  usuario,
  usuarioId,
  editable,
  admin,
}: Props) {
  const router = useRouter(),
    params = useSearchParams();
  const [tab, setTab] = useState(params.get("tab") ?? "stock"),
    [q, setQ] = useState(""),
    [open, setOpen] = useState<Record<string, boolean>>({}),
    [nuevo, setNuevo] = useState<ConteoInput | null>(null),
    [conteoActual, setConteoActual] = useState<ConteoVista | null>(null),
    [fechas, setFechas] = useState<{
      id: string;
      elaboracion: string;
      vencimiento: string;
      motivo: string;
    } | null>(null),
    [pending, start] = useTransition();
  const lotes = ps
    .flatMap((p) =>
      p.lotes
        .filter((l) => l.total > 0)
        .map((l) => ({
          ...l,
          producto: p.nombre,
          productoId: p.id,
          ppp: p.ppp,
        })),
    )
    .sort((a, b) =>
      (a.vencimiento ?? "9999").localeCompare(b.vencimiento ?? "9999"),
    );
  const proximos = lotes.filter(
      (l) => l.estado === "proximo" || l.estado === "urgente",
    ),
    vencidos = lotes.filter((l) => l.estado === "vencido"),
    urgentes = lotes.filter((l) => l.estado === "urgente"),
    amarillos = lotes.filter((l) => l.estado === "proximo");
  const suma = (ls: typeof lotes) => ls.reduce((a, l) => a + l.total, 0);
  function run(
    fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>,
    done?: (data: unknown) => void,
  ) {
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) {
          toast.error(r.error ?? "No se pudo guardar.");
          return;
        }
        toast.success("Guardado.");
        done?.(r.data);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
      }
    });
  }
  function abrirConteo(id:string){start(async()=>{try{setConteoActual(await actions.cargarConteo(id));}catch(e){toast.error(e instanceof Error?e.message:"No se pudo abrir el conteo.");}});}
  function iniciar(
    tipo: ConteoInput["tipo"],
    productoId?: string,
    loteId?: string,
  ) {
    setNuevo({
      tipo,
      fecha: hoyStock(),
      productoId,
      loteId,
      retirarConsignacion: false,
      destinoBaja: tipo === "BAJA_VENCIMIENTO" ? "desechado" : undefined,
    });
  }
  const kpis = [
    {
      k: "En depósito",
      v: fmtNumber(ps.reduce((a, p) => a + p.enDeposito, 0)),
      d: "Unidades en tu depósito",
    },
    {
      k: "En consignación",
      v: fmtNumber(ps.reduce((a, p) => a + p.enConsignacion, 0)),
      d: "En clientes, todavía propias",
    },
    {
      k: "Próximos a vencer",
      v: fmtNumber(suma(proximos)),
      d: `${proximos.length} lotes · hasta ${config.umbralAmarilloDias} días`,
      tab: "vencimientos",
    },
    {
      k: "Vencidos",
      v: fmtNumber(suma(vencidos)),
      d: `${vencidos.length} lotes para dar de baja`,
      tab: "vencimientos",
    },
    {
      k: "Valor del inventario",
      v: fmtMoney(ps.reduce((a, p) => a + p.valorACosto, 0)),
      d: `${ps.filter((p) => p.estado === "sin" || p.estado === "reponer").length} bajo mínimo · total propio × PPP`,
    },
  ];
  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Stock</h1>
          <p className="text-sm text-muted-foreground">
            Producto terminado por producto y lote, con vencimientos y conteo de
            depósito.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {admin && (
            <Button variant="outline" onClick={() => setTab("consistencia")}>
              Verificar consistencia
            </Button>
          )}
          {editable && (
            <>
              <Button variant="outline" onClick={() => iniciar("DEPOSITO")}>
                Conteo de depósito
              </Button>
              <Button
                onClick={() => router.push("/movimientos/nuevo?tipo=elegir")}
              >
                Nuevo movimiento
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="flex gap-1 overflow-x-auto border-b" role="tablist">
        {[
          ["stock", "Stock por lote"],
          ["vencimientos", "Vencimientos"],
          ["historial", "Historial"],
          ["configuracion", "Configuración"],
          ...(admin ? [["consistencia", "Consistencia"]] : []),
        ].map(([v, n]) => (
          <button
            key={v}
            role="tab"
            aria-selected={tab === v}
            className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm ${tab === v ? "border-primary font-semibold" : "border-transparent text-muted-foreground"}`}
            onClick={() => setTab(v)}
          >
            {n}
          </button>
        ))}
      </div>
      {lotes.some(l=>!l.vencimiento) && <Tarjeta className="border-amber-200 bg-amber-50 text-sm">Hay {lotes.filter(l=>!l.vencimiento).length} lotes sin fecha de vencimiento informada. Completá sus fechas con el respaldo de Gina desde “Fechas”. La vida útil se configura por producto y no cambia las fechas de los lotes existentes.</Tarjeta>}
      {historial.some((c) => c.estado === "BORRADOR") && (
        <Tarjeta className="bg-amber-50">
          <b>Hay un conteo en curso.</b> Los movimientos siguen habilitados; al
          confirmar se comprueba que el stock no haya cambiado.{" "}
          <button className="underline" onClick={() => setTab("historial")}>
            Retomar borrador
          </button>
        </Tarjeta>
      )}
      {tab === "stock" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {kpis.map((k) => (
              <button
                key={k.k}
                onClick={() => k.tab && setTab(k.tab)}
                className="rounded-xl border bg-card p-4 text-left"
              >
                <p className="text-xs uppercase text-muted-foreground">{k.k}</p>
                <p className="my-1 text-xl font-bold tabular-nums">{k.v}</p>
                <p className="text-xs text-muted-foreground">{k.d}</p>
              </button>
            ))}
          </div>
          <AlertasStock productos={ps} />
          <Input
            aria-label="Buscar producto o lote"
            placeholder="Buscar producto, código o lote…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="overflow-auto rounded-xl border bg-card">
            <table className={claseTabla}>
              <thead>
                <tr>
                  {[
                    "Producto / lote",
                    "Elaboración",
                    "Vence",
                    "Días",
                    "Estado",
                    "Depósito",
                    "Consignación",
                    "Total propio",
                    "PPP",
                    "Valor",
                    "",
                  ].map((h, i) => (
                    <th key={i}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ps
                  .filter((p) =>
                    [p.nombre, p.sku, ...p.lotes.map((l) => l.lote)]
                      .join(" ")
                      .toLowerCase()
                      .includes(q.toLowerCase()),
                  )
                  .map((p) => {
                    const ls = p.lotes.filter((l) => l.total > 0);
                    return (
                      <Fragment key={p.id}>
                        <tr className="font-medium">
                          <td>
                            <button
                              className="text-left"
                              onClick={() =>
                                setOpen({ ...open, [p.id]: !open[p.id] })
                              }
                              aria-expanded={!!open[p.id]}
                            >
                              {open[p.id] ? "▾" : "▸"} {p.nombre}
                              <small className="ml-4 block font-normal text-muted-foreground">
                                {p.sku} · {ls.length} lotes
                              </small>
                            </button>
                          </td>
                          <td>—</td>
                          <td>
                            {fmtDate(
                              ls.find((l) => l.vencimiento)?.vencimiento,
                            )}
                          </td>
                          <td>—</td>
                          <td>
                            <span
                              className={
                                p.estado === "ok"
                                  ? "text-green-700"
                                  : p.estado === "cerca"
                                    ? "text-amber-700"
                                    : "text-destructive"
                              }
                            >
                              {p.estado === "ok"
                                ? "OK"
                                : p.estado === "cerca"
                                  ? "Cerca del mínimo"
                                  : "Bajo mínimo"}
                            </span>
                            <small className="block text-muted-foreground">
                              mín. {p.minimo} u
                            </small>
                          </td>
                          <td>{fmtNumber(p.enDeposito)}</td>
                          <td>{fmtNumber(p.enConsignacion)}</td>
                          <td>{fmtNumber(p.totalPropio)}</td>
                          <td>{fmtMoney(p.ppp)}</td>
                          <td>{fmtMoney(p.valorACosto)}</td>
                          <td />
                        </tr>
                        {open[p.id] &&
                          ls.map((l) => (
                            <tr
                              key={l.id}
                              className={
                                l.estado === "vencido"
                                  ? "bg-stone-100"
                                  : l.estado === "urgente"
                                    ? "bg-red-50"
                                    : "bg-muted/20"
                              }
                            >
                              <td className="pl-8">{l.lote}</td>
                              <td>{fmtDate(l.elaboracion)}</td>
                              <td>{fmtDate(l.vencimiento)}</td>
                              <td>{l.dias ?? "—"}</td>
                              <td>
                                <EstadoLote estado={l.estado} />
                              </td>
                              <td>{l.enDeposito}</td>
                              <td>
                                {l.enConsignacion}
                                <small className="block max-w-44 text-xs text-muted-foreground">
                                  {l.clientes
                                    .map((c) => `${c.cliente} (${c.unidades})`)
                                    .join(", ")}
                                </small>
                              </td>
                              <td>{l.total}</td>
                              <td>—</td>
                              <td>{fmtMoney(l.total * p.ppp)}</td>
                              <td>
                                <div className="flex flex-wrap gap-1">
                                  {editable && (
                                    <Button
                                      variant={
                                        l.estado === "vencido"
                                          ? "destructive"
                                          : "outline"
                                      }
                                      size="sm"
                                      onClick={() =>
                                        iniciar(
                                          l.estado === "vencido"
                                            ? "BAJA_VENCIMIENTO"
                                            : "LOTE",
                                          p.id,
                                          l.id,
                                        )
                                      }
                                    >
                                      {l.estado === "vencido"
                                        ? "Dar de baja"
                                        : "Ajustar"}
                                    </Button>
                                  )}
                                  <Link
                                    className="px-2 py-1 text-xs underline"
                                    href={`/stock/lotes/${l.id}?producto=${p.id}`}
                                    prefetch={false}
                                  >
                                    Historial
                                  </Link>
                                  {admin && (
                                    <button
                                      className="px-2 py-1 text-xs underline"
                                      onClick={() =>
                                        setFechas({
                                          id: l.id,
                                          elaboracion: l.elaboracion ?? "",
                                          vencimiento: l.vencimiento ?? "",
                                          motivo: "",
                                        })
                                      }
                                    >
                                      Fechas
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                      </Fragment>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Salidas por FEFO: vence primero, sale primero. Total propio =
            depósito + consignación. Los lotes vacíos se conservan en el
            historial.
          </p>
        </>
      )}
      {tab === "vencimientos" && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ["Vencidos", suma(vencidos) + " u"],
              [`Hasta ${config.umbralRojoDias} días`, suma(urgentes) + " u"],
              [
                `${config.umbralRojoDias + 1}–${config.umbralAmarilloDias} días`,
                suma(amarillos) + " u",
              ],
              [
                "Valor en riesgo",
                fmtMoney(
                  [...vencidos, ...urgentes].reduce(
                    (a, l) => a + l.total * l.ppp,
                    0,
                  ),
                ),
              ],
            ].map(([k, v]) => (
              <Tarjeta key={k}>
                <p className="text-xs text-muted-foreground">{k}</p>
                <p className="text-xl font-semibold">{v}</p>
              </Tarjeta>
            ))}
          </div>
          <div className="overflow-auto rounded-xl border bg-card">
            <table className={claseTabla}>
              <thead>
                <tr>
                  {[
                    "Vence",
                    "Días",
                    "Producto / lote",
                    "Estado",
                    "Depósito",
                    "Consignación",
                    "Clientes",
                    "",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lotes.map((l) => (
                  <tr key={l.productoId + l.id}>
                    <td>{fmtDate(l.vencimiento)}</td>
                    <td>{l.dias ?? "—"}</td>
                    <td>
                      {l.producto}
                      <small className="block text-muted-foreground">
                        {l.lote}
                      </small>
                    </td>
                    <td>
                      <EstadoLote estado={l.estado} />
                    </td>
                    <td>{l.enDeposito}</td>
                    <td>{l.enConsignacion}</td>
                    <td>
                      {l.clientes
                        .map((c) => `${c.cliente} (${c.unidades})`)
                        .join(", ") || "—"}
                    </td>
                    <td>
                      {editable && l.estado === "vencido" && (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() =>
                            iniciar("BAJA_VENCIMIENTO", l.productoId, l.id)
                          }
                        >
                          Dar de baja
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AlertasStock productos={ps} />
        </>
      )}
      {tab === "historial" && (
        <div className="space-y-3">
          {!historial.length && <Tarjeta>No hay conteos registrados.</Tarjeta>}
          {historial.map((c) => (
            <Tarjeta key={c.id}>
              <details>
                <summary className="cursor-pointer">
                  <b>
                    {fmtDate(c.fecha)} · {TIPOS_CONTEO[c.tipo]}
                  </b>{" "}
                  · {c.usuario} · {c.estado}
                  <span className="mt-1 block text-sm text-muted-foreground">
                    {c.lotesContados} lotes contados · {c.lotesConDiferencia}{" "}
                    con diferencia · faltante {c.faltanteU} u · sobrante{" "}
                    {c.sobranteU} u · impacto {fmtMoney(c.impacto)}
                  </span>
                </summary>
                <div className="mt-4 space-y-3">
                  {c.lineas.map((l) => (
                    <p key={l.id} className="text-sm">
                      <b>
                        {l.producto} / {l.lote}
                      </b>{" "}
                      ·{" "}
                      {l.contado === null
                        ? "No contado"
                        : l.diferencia === 0
                          ? "Contado, sin ajuste"
                          : `${l.diferencia ?? 0} u · ${l.motivo} · ${fmtMoney((l.diferencia ?? 0) * Number(l.ppp))}`}{" "}
                      {l.nota && `· ${l.nota}`}
                    </p>
                  ))}
                  {c.asientoId && (
                    <Link
                      href={`/finanzas/asientos/${c.asientoId}`}
                      className="text-sm underline"
                    >
                      Ver asiento {c.asientoId.slice(0, 8)}
                    </Link>
                  )}
                  {c.estado === "CONFIRMADO" && (
                    <a
                      className="ml-3 text-sm underline"
                      href={`/api/stock/conteos/${c.id}/pdf`}
                      target="_blank"
                    >
                      Acta del conteo (PDF)
                    </a>
                  )}
                </div>
              </details>
              {editable &&
                c.estado === "BORRADOR" &&
                (c.usuarioId === usuarioId || admin) && (
                  <Button className="mt-3" onClick={() => abrirConteo(c.id)}>
                    Continuar conteo
                  </Button>
                )}
            </Tarjeta>
          ))}
        </div>
      )}
      {tab === "consistencia" && admin && (
        <>
          <Tarjeta>
            <h2 className="font-semibold">Verificar consistencia</h2>
            <p className="mt-2 text-sm">
              Compara el depósito materializado con la suma de movimientos por
              lote: producción + devoluciones + ajustes con signo − ventas −
              consignaciones − otras salidas. Excluye anulados y ventas de
              consignación, que no tocan depósito. Las devoluciones de notas de
              crédito son entradas trazables.
            </p>
            <p className="mt-2 text-sm">
              Un saldo inicial sin movimientos requiere Apertura de stock a la
              fecha de corte, a PPP y contra Capital, coordinada con la apertura
              contable. La apertura agrega el respaldo y el asiento; no modifica
              el stock físico del lote.
            </p>
          </Tarjeta>
          <div className="overflow-auto rounded-xl border bg-card">
            <table className={claseTabla}>
              <thead>
                <tr>
                  {[
                    "Producto / lote",
                    "Según lote",
                    "Según movimientos",
                    "Diferencia",
                    "Explicación / acción",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {consistencia.map((f) => (
                  <tr key={f.productoId + f.loteId}>
                    <td>
                      {f.producto} / {f.lote}
                    </td>
                    <td>{f.materializado}</td>
                    <td>{f.segunMovimientos}</td>
                    <td
                      className={
                        f.diferencia ? "font-semibold text-destructive" : ""
                      }
                    >
                      {f.diferencia}
                    </td>
                    <td>
                      {f.diferencia === 0 ? (
                        "Consistente"
                      ) : (
                        <>
                          <p className="mb-2 text-xs">
                            {f.diferencia > 0
                              ? "Posible saldo inicial sin respaldo. Confirmá la fecha y el histórico antes de abrir."
                              : "Revisá el historial antes de corregir con un conteo."}
                          </p>
                          <div className="flex gap-2">
                            {f.diferencia > 0 && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  iniciar("APERTURA", f.productoId, f.loteId)
                                }
                              >
                                Crear apertura
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                iniciar("LOTE", f.productoId, f.loteId)
                              }
                            >
                              Contar lote
                            </Button>
                          </div>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {tab === "configuracion" && (
        <ConfiguracionPanel
          productos={ps}
          config={config}
          motivos={motivos}
          admin={admin}
        />
      )}
      <Dialog open={!!nuevo} onOpenChange={(v) => !v && setNuevo(null)}>
        <DialogContent className="max-h-[90vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>{TIPOS_CONTEO[nuevo?.tipo ?? "DEPOSITO"]}</DialogTitle>
            <DialogDescription>
              Cuenta {usuario}. El depósito se cuenta por lote; la consignación
              se controla por separado.
            </DialogDescription>
          </DialogHeader>
          {nuevo && (
            <div className="space-y-4">
              <Campo label="Fecha">
                <Input
                  type="date"
                  value={nuevo.fecha}
                  onChange={(e) =>
                    setNuevo({ ...nuevo, fecha: e.target.value })
                  }
                />
              </Campo>
              {!nuevo.loteId && (
                <Campo label="Alcance">
                  <Elegir
                    value={nuevo.productoId ?? ""}
                    onChange={(e) =>
                      setNuevo({
                        ...nuevo,
                        productoId: e.target.value || undefined,
                        tipo: e.target.value ? "PRODUCTO" : "DEPOSITO",
                      })
                    }
                  >
                    <option value="">Todo el depósito</option>
                    {ps.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                  </Elegir>
                </Campo>
              )}
              {nuevo.tipo === "BAJA_VENCIMIENTO" && (
                <>
                  <Campo label="Qué se hizo con el producto">
                    <Elegir
                      value={nuevo.destinoBaja}
                      onChange={(e) =>
                        setNuevo({
                          ...nuevo,
                          destinoBaja: e.target
                            .value as ConteoInput["destinoBaja"],
                        })
                      }
                    >
                      <option value="desechado">Se desechó</option>
                      <option value="muestra_interna">Muestra interna</option>
                      <option value="devuelto_fabrica">
                        Devuelto a la fábrica
                      </option>
                    </Elegir>
                  </Campo>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={nuevo.retirarConsignacion}
                      onChange={(e) =>
                        setNuevo({
                          ...nuevo,
                          retirarConsignacion: e.target.checked,
                        })
                      }
                    />
                    Retirar y dar de baja también las unidades en consignación
                  </label>
                </>
              )}
              {nuevo.tipo === "APERTURA" && (
                <p className="text-sm text-amber-800">
                  Usá la fecha de corte respaldada por Nati y coordiná este
                  asiento contra Capital con la apertura contable. No crea
                  unidades adicionales.
                </p>
              )}
              <Button
                disabled={pending}
                onClick={() =>
                  run(
                    () => actions.nuevoConteo(nuevo),
                    (data) => {
                      setNuevo(null);
                      setTab("historial");
                      abrirConteo(data as string);
                    },
                  )
                }
              >
                Empezar a contar
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {conteoActual && (
        <ConteoDialog
          key={conteoActual.id}
          conteo={conteoActual}
          productos={ps}
          motivos={motivos}
          cerrar={() => {
            setConteoActual(null);
            router.refresh();
            setTab("historial");
          }}
        />
      )}
      <Dialog open={!!fechas} onOpenChange={(v) => !v && setFechas(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Fechas del lote</DialogTitle>
            <DialogDescription>
              La corrección queda registrada en auditoría con su motivo.
            </DialogDescription>
          </DialogHeader>
          {fechas && (
            <>
              <Campo label="Elaboración">
                <Input
                  type="date"
                  value={fechas.elaboracion}
                  onChange={(e) =>
                    setFechas({ ...fechas, elaboracion: e.target.value })
                  }
                />
              </Campo>
              <Campo label="Vencimiento">
                <Input
                  type="date"
                  value={fechas.vencimiento}
                  onChange={(e) =>
                    setFechas({ ...fechas, vencimiento: e.target.value })
                  }
                />
              </Campo>
              <Campo label="Motivo">
                <Input
                  value={fechas.motivo}
                  onChange={(e) =>
                    setFechas({ ...fechas, motivo: e.target.value })
                  }
                />
              </Campo>
              <Button
                disabled={pending}
                onClick={() =>
                  run(
                    () => actions.corregirFechas(fechas),
                    () => setFechas(null),
                  )
                }
              >
                Guardar fechas
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
