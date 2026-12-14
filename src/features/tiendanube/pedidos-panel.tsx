"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Elegir } from "@/components/gestion/primitives";
import { Button } from "@/components/ui/button";
import { fmtDate, fmtDateHora, fmtMoney } from "@/lib/format";

import {
  controlarPedidosAhora,
  marcarPedidoRevisado,
  reprocesarPedido,
} from "./actions";
import type { PedidoTN } from "./queries";

const RESULTADO: Record<string, { label: string; cls: string }> = {
  cargado: { label: "Cargado", cls: "bg-green-100 text-green-800" },
  cargado_con_aviso: { label: "Cargado con aviso", cls: "bg-amber-100 text-amber-800" },
  sin_cargar: { label: "Sin cargar", cls: "bg-red-100 text-red-800" },
  error: { label: "Error", cls: "bg-red-100 text-red-800" },
  cancelado: { label: "Cancelado en la tienda", cls: "bg-stone-200 text-stone-700" },
};
const PAGO: Record<string, string> = {
  paid: "Pagado",
  pending: "Pendiente",
  authorized: "Autorizado",
  abandoned: "Abandonado",
  voided: "Anulado",
  refunded: "Devuelto",
};
const FACT: Record<string, string> = {
  pendiente: "pendiente de facturar",
  sistema: "facturada",
  externa: "factura externa",
  sin_comprobante: "sin comprobante",
};
const EVENTOS = ["order/created", "order/paid", "order/cancelled"];
const ORIGEN: Record<string, string> = {
  historico: "Antes del registro",
  control_diario: "Control diario",
  manual: "Manual",
};
const origenLabel = (o: string | null) =>
  !o ? "—" : o.startsWith("webhook:") ? `Webhook ${o.slice(8)}` : (ORIGEN[o] ?? o);

export function PedidosTNPanel({
  conectada,
  ultimoSync,
  syncResumen,
  ultimoWebhook,
  firmaInvalida,
  ultimoControl,
  pedidos,
  editable,
}: {
  conectada: boolean;
  ultimoSync: string | null;
  syncResumen: { actualizados?: number; sinMatch?: number; errores?: number } | null;
  ultimoWebhook: { fecha?: string; evento?: string | null } | null;
  firmaInvalida: { fecha?: string; veces?: number } | null;
  ultimoControl: {
    fecha?: string;
    enTienda?: number;
    procesados?: number;
    nuevos?: number;
    errores?: number;
    webhooks?: { evento: string; url: string }[] | null;
  } | null;
  pedidos: PedidoTN[];
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [filtro, setFiltro] = useState<"todos" | "problema">("todos");

  const run = (fn: () => Promise<{ ok: true; msg?: string } | { ok: false; error: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast.success(r.msg ?? "Listo.");
      else toast.error(r.error);
      router.refresh();
    });

  const [hace60] = useState(() =>
    new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10),
  );
  const ult60 = pedidos.filter((p) => (p.fechaPedido ?? "9999") >= hace60);
  const cuenta = (r: string) => ult60.filter((p) => p.resultado === r).length;
  const problema = (p: PedidoTN) =>
    ["cargado_con_aviso", "sin_cargar", "error"].includes(p.resultado) && !p.revisado;
  const lista = filtro === "problema" ? pedidos.filter(problema) : pedidos;

  const firmaRechazada =
    !!firmaInvalida?.fecha && (!ultimoWebhook?.fecha || firmaInvalida.fecha > ultimoWebhook.fecha);
  const registrados = ultimoControl?.webhooks?.map((w) => w.evento) ?? null;
  const faltanEventos = registrados ? EVENTOS.filter((e) => !registrados.includes(e)) : [];

  const kpis = [
    { k: "Pedidos recibidos", v: ult60.length, d: "últimos 60 días" },
    { k: "Cargados", v: cuenta("cargado"), d: "como venta, sin avisos" },
    { k: "Con aviso", v: cuenta("cargado_con_aviso"), d: "pago pendiente, línea sin mapear…" },
    { k: "Sin cargar / error", v: cuenta("sin_cargar") + cuenta("error"), d: "necesitan acción" },
    { k: "Cancelados", v: cuenta("cancelado"), d: "en la tienda" },
  ];

  return (
    <div className="mx-auto max-w-[1400px] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Pedidos Tienda Nube</h1>
          <p className="text-sm text-muted-foreground">
            Cada pedido de la tienda y qué hizo el sistema con él. Los pedidos entran como venta
            pendiente de facturar; lo que no se pudo cargar queda acá con el motivo.
          </p>
        </div>
        {editable && (
          <Button disabled={pending} onClick={() => run(controlarPedidosAhora)}>
            {pending ? "Controlando…" : "Controlar contra Tienda Nube"}
          </Button>
        )}
      </div>

      {!conectada && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          ⛔ <b>La integración no está conectada.</b> Los pedidos no entran. Hay que reconectarla
          desde Configuración → Integraciones.
        </div>
      )}
      {firmaRechazada && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          ⛔ <b>Tienda Nube está mandando pedidos que el sistema rechaza</b> (firma inválida,{" "}
          {firmaInvalida?.veces ?? 1} vez/veces, última {fmtDateHora(firmaInvalida?.fecha)}). Avisale a
          Fede. Mientras tanto el control diario los recupera.
        </div>
      )}
      {faltanEventos.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ⚠️ En la tienda faltan los avisos de: <b>{faltanEventos.join(", ")}</b>. Un admin tiene que
          tocar &quot;Registrar webhooks&quot; en Configuración → Integraciones.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-[11px] uppercase text-muted-foreground">Último pedido recibido (webhook)</p>
          <p className="mt-1 font-semibold">
            {ultimoWebhook?.fecha ? fmtDateHora(ultimoWebhook.fecha) : "—"}
          </p>
          <p className="text-xs text-muted-foreground">
            {ultimoWebhook?.evento ?? "Tienda Nube avisa al crear, pagar o cancelar un pedido"}
          </p>
        </div>
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-[11px] uppercase text-muted-foreground">Último control contra la tienda</p>
          <p className="mt-1 font-semibold">
            {ultimoControl?.fecha ? fmtDateHora(ultimoControl.fecha) : "—"}
          </p>
          <p className="text-xs text-muted-foreground">
            {ultimoControl?.fecha
              ? `${ultimoControl.enTienda ?? 0} pedidos en la tienda (60 d) · ${ultimoControl.nuevos ?? 0} faltaban · ${ultimoControl.errores ?? 0} con error`
              : "Corre todos los días a la madrugada"}
          </p>
          {registrados && (
            <p className="text-xs text-muted-foreground">
              Avisos registrados: {registrados.length ? registrados.join(", ") : "ninguno"}
            </p>
          )}
        </div>
        <div className="rounded-xl border bg-card p-4 text-sm">
          <p className="text-[11px] uppercase text-muted-foreground">Última sincronización de stock</p>
          <p className="mt-1 font-semibold">{ultimoSync ? fmtDateHora(ultimoSync) : "—"}</p>
          <p className="text-xs text-muted-foreground">
            {syncResumen
              ? `${syncResumen.actualizados ?? 0} variantes actualizadas · ${syncResumen.sinMatch ?? 0} sin match · ${syncResumen.errores ?? 0} errores`
              : ""}
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-5">
        {kpis.map((t) => (
          <div key={t.k} className="rounded-xl border bg-card p-4">
            <p className="text-[11px] uppercase text-muted-foreground">{t.k}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{t.v}</p>
            <p className="text-xs text-muted-foreground">{t.d}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <Elegir
          className="w-auto"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value as typeof filtro)}
        >
          <option value="todos">Todos los pedidos (últimos 90 días)</option>
          <option value="problema">Solo los que necesitan revisión</option>
        </Elegir>
        <span className="text-xs text-muted-foreground">{lista.length} pedidos</span>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[1150px] text-left text-sm [&_td]:p-2.5 [&_th]:p-2.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_tr]:border-b">
          <thead className="bg-muted/40">
            <tr>
              <th>Pedido</th>
              <th>Fecha</th>
              <th>Comprador</th>
              <th className="!text-right">Total</th>
              <th>Pago</th>
              <th>Resultado</th>
              <th>Avisos / motivo</th>
              <th>Venta</th>
              <th>Entró por</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lista.map((p) => {
              const r = RESULTADO[p.resultado] ?? { label: p.resultado, cls: "bg-muted" };
              return (
                <tr key={p.id} className="align-top">
                  <td className="font-semibold">{p.numero ? `#${p.numero}` : `id ${p.orderId}`}</td>
                  <td className="whitespace-nowrap">{fmtDate(p.fechaPedido)}</td>
                  <td>{p.comprador ?? "—"}</td>
                  <td className="text-right tabular-nums">{p.total ? fmtMoney(p.total) : "—"}</td>
                  <td>{p.estadoPago ? (PAGO[p.estadoPago] ?? p.estadoPago) : "—"}</td>
                  <td>
                    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${r.cls}`}>
                      {r.label}
                    </span>
                    {p.revisado && problema({ ...p, revisado: false }) && (
                      <div className="text-xs text-muted-foreground">revisado</div>
                    )}
                  </td>
                  <td className="max-w-[380px] text-xs">
                    {p.error && <div className="text-red-700">{p.error}</div>}
                    {p.avisos.map((a, i) => (
                      <div key={i}>• {a}</div>
                    ))}
                    {!p.error && !p.avisos.length && <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="text-xs">
                    {p.movimientoId ? (
                      <Link href={`/movimientos/${p.movimientoId}`} className="text-primary hover:underline">
                        Ver venta
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">sin venta</span>
                    )}
                    {p.estadoFacturacion && (
                      <div className="text-muted-foreground">{FACT[p.estadoFacturacion] ?? p.estadoFacturacion}</div>
                    )}
                  </td>
                  <td className="text-xs text-muted-foreground">
                    {origenLabel(p.ultimoOrigen)}
                    {p.intentos > 1 && <div>{p.intentos} intentos</div>}
                  </td>
                  <td className="whitespace-nowrap">
                    {editable && (
                      <div className="flex flex-col gap-1">
                        {(p.resultado === "sin_cargar" || p.resultado === "error") && (
                          <Button size="sm" disabled={pending} onClick={() => run(() => reprocesarPedido(p.orderId))}>
                            Reprocesar
                          </Button>
                        )}
                        {problema(p) && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={() => run(() => marcarPedidoRevisado(p.id))}
                          >
                            Marcar revisado
                          </Button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {!lista.length && (
              <tr>
                <td colSpan={10} className="p-8 text-center text-muted-foreground">
                  No hay pedidos para mostrar.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Para comparar con el listado del panel de Tienda Nube: acá figura todo pedido que el sistema vio
        (por aviso de la tienda o por el control diario). Si un número del panel no aparece, tocá
        &quot;Controlar contra Tienda Nube&quot;.
      </p>
    </div>
  );
}
