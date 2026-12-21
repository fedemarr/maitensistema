"use client";
import {
  itemEnvio,
  tipoDeItem,
  TRANSPORTISTAS,
  validarItemsEnvio,
  validarTotalTienda,
} from "./envio";
import { etiquetaIva } from "@/lib/iva";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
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
import { MoneyInput } from "@/components/gestion/money-input";
import { fmtMoney,fmtDate } from "@/lib/format";
import { hoy } from "@/features/tesoreria/schema";
import {
  completarPrecio,
  importesComprobante,
  condicionVenta,
} from "@/features/afip/importes";
import {
  emitirComprobante,
  guardarBorrador,
  proximoComprobante,
} from "./actions";
import { importesNc } from "./calculos";
import type { DatosFacturacion } from "./queries";
import type { EmitirInput, ItemFactura } from "./schema";
const nuevoItem = (): ItemFactura => ({
  productoId: null,
  descripcion: "",
  cantidad: 1,
  precioNeto: 0,
  precioBruto: 0,
  ancla: "bruto",
});
export function FormularioFactura({
  data: d,
  tipo = "factura",
  movimientoId = null,
  facturaRefId = null,
  borrador,
  onDone,
}: {
  data: DatosFacturacion;
  tipo?: "factura" | "nc" | "nd";
  movimientoId?: string | null;
  facturaRefId?: string | null;
  borrador?: EmitirInput;
  onDone: () => void;
}) {
  const router = useRouter(),
    [pending, start] = useTransition();
  const mov = d.ventas.find((v) => v.id === movimientoId),
    ref = d.comprobantes.find((f) => f.id === facturaRefId);
  function itemsVenta(id: string) {
    const prods = d.items
      .filter((i) => i.movimientoId === id)
      .map((i) => ({
        tipoItem: "PRODUCTO" as const,
        productoId: i.productoId,
        descripcion:
          d.productos.find((p) => p.id === i.productoId)?.nombre ?? "Producto",
        cantidad: i.cantidad,
        precioNeto: Number(i.precioNeto),
        precioBruto: Number(i.precioBruto),
        ancla: i.precioAncla as "bruto" | "neto",
      }));
    const v = d.ventas.find((v) => v.id === id);
    return v && Number(v.envioCobradoBruto) > 0
      ? [...prods, itemEnvio(v)]
      : prods;
  }

  function itemsFactura(id: string) {
    const f = d.comprobantes.find((f) => f.id === id);
    return f?.itemsJson
      ? (JSON.parse(f.itemsJson) as ItemFactura[])
      : f?.movimientoId
        ? itemsVenta(f.movimientoId)
        : [];
  }
  const [form, setForm] = useState<EmitirInput>(
    () =>
      borrador ?? {
        solicitudId: crypto.randomUUID(),
        tipo,
        clienteId: mov?.clienteId ?? ref?.clienteId ?? "",
        fecha: hoy(),
        condicionVenta: mov
          ? (condicionVenta(mov.medioPago) as EmitirInput["condicionVenta"])
          : "Cuenta corriente",
        movimientoId,
        facturaRefId,
        items: mov
          ? itemsVenta(mov.id)
          : ref && tipo === "nc"
            ? itemsFactura(ref.id)
            : [nuevoItem()],
        observaciones: "",
        motivo: "",
        alcance: "total",
        vuelveStock: false,
      },
  );
  const [proximo, setProximo] = useState<{
    puntoVenta: number;
    numero: number;
  } | null>(null);
  const [confirmando, setConfirmando] = useState(false),
    [pdf, setPdf] = useState<string | null>(null),
    [origen, setOrigen] = useState(movimientoId ? "vincular" : "nueva");
  const cli = d.clientes.find((c) => c.id === form.clienteId),
    esA = cli?.condicionIva === "responsable_inscripto",
    letra = esA ? "A" : "B",
    fOriginal = d.comprobantes.find((f) => f.id === form.facturaRefId),
    imp = importesComprobante(letra, form.items);
  const ncs = d.comprobantes.filter(
      (f) =>
        f.comprobanteAsociadoId === fOriginal?.id &&
        f.tipoComprobante.startsWith("NC"),
    ),
    saldo = fOriginal
      ? Number(fOriginal.importeTotal) -
        ncs.reduce((a, f) => a + Number(f.importeTotal), 0)
      : 0;
  let importes = imp;
  try {
    if (form.tipo === "nc" && fOriginal)
      importes = importesNc(
        letra,
        form.alcance ?? "total",
        form.items,
        fOriginal,
        ncs,
      );
  } catch {}
  const total =
    form.tipo === "nc" && form.alcance === "total" ? saldo : imp.total;
  function patch(v: Partial<EmitirInput>) {
    setForm({ ...form, ...v });
    setConfirmando(false);
  }
  function cambiarItem(i: number, v: Partial<ItemFactura>) {
    patch({
      items: form.items.map((it, j) => (i === j ? { ...it, ...v } : it)),
    });
  }
  function elegirRef(id: string) {
    const f = d.comprobantes.find((f) => f.id === id);
    patch({
      facturaRefId: id || null,
      clienteId: f?.clienteId ?? form.clienteId,
      items: form.tipo === "nc" && f ? itemsFactura(id) : form.items,
    });
  }
  function ejecutar(emitir: boolean) {
    try {
      validarItemsEnvio(form.items);
      if (emitir && form.tipo === "factura")
        validarTotalTienda(
          total,
          d.ventas.find((v) => v.id === form.movimientoId)?.tiendanubeTotal,
        );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Revisá el envío.");
      return;
    }
    start(async () => {
      try {
        const r = emitir
          ? await emitirComprobante(form)
          : await guardarBorrador(form);
        if (!r.ok) {
          toast.error(r.error);
          return;
        }
        toast.success(emitir ? "Comprobante emitido." : "Borrador guardado.");
        router.refresh();
        onDone();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "No se pudo completar.");
      }
    });
  }
  async function preview() {
    const r = await fetch("/api/facturacion/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    if (!r.ok) {
      toast.error("Revisá cliente e importes antes de previsualizar.");
      return;
    }
    if (pdf) URL.revokeObjectURL(pdf);
    setPdf(URL.createObjectURL(await r.blob()));
  }
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        {form.tipo !== "factura" && (
          <Campo
            label={
              form.tipo === "nc"
                ? "Factura a corregir *"
                : "Sobre la factura (opcional)"
            }
          >
            <Elegir
              value={form.facturaRefId ?? ""}
              onChange={(e) => elegirRef(e.target.value)}
            >
              <option value="">Elegir factura…</option>
              {d.comprobantes
                .filter((f) => ["A", "B"].includes(f.tipoComprobante) && f.cae)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.tipoComprobante} {String(f.puntoVenta).padStart(5, "0")}-
                    {String(f.numero).padStart(8, "0")} ·{" "}
                    {d.clientes.find((c) => c.id === f.clienteId)?.razonSocial}{" "}
                    · {fmtMoney(Number(f.importeTotal))}
                  </option>
                ))}
            </Elegir>
          </Campo>
        )}
        <Campo label="Cliente *">
          <Elegir
            value={form.clienteId}
            disabled={Boolean(form.facturaRefId)}
            onChange={(e) =>
              patch({ clienteId: e.target.value, movimientoId: null })
            }
          >
            <option value="">Elegir cliente…</option>
            {d.clientes
              .filter((c) => c.activo || c.id === form.clienteId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombreFantasia || c.razonSocial}
                </option>
              ))}
          </Elegir>
          <small className="text-xs text-muted-foreground">
            {etiquetaIva(cli?.condicionIva)} ·{" "}
            {cli?.mailFacturacion ||
              cli?.mailContacto ||
              "Sin mail: completar en Clientes"}
          </small>
        </Campo>
        <Campo label="Fecha de emisión">
          <Input
            type="date"
            value={form.fecha}
            onChange={(e) => patch({ fecha: e.target.value })}
          />
        </Campo>
        {form.tipo === "factura" && (
          <>
            <Campo label="Condición de venta">
              <Elegir
                value={form.condicionVenta}
                onChange={(e) =>
                  patch({
                    condicionVenta: e.target
                      .value as EmitirInput["condicionVenta"],
                  })
                }
              >
                {[
                  "Contado",
                  "Transferencia bancaria",
                  "Cuenta corriente",
                  "Otra",
                ].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Elegir>
            </Campo>
            <Campo label="Origen">
              <Elegir
                value={origen}
                onChange={(e) => {
                  setOrigen(e.target.value);
                  patch({ movimientoId: null, items: [nuevoItem()] });
                }}
              >
                <option value="nueva">Venta nueva</option>
                <option value="vincular">Vincular a venta ya cargada</option>
              </Elegir>
            </Campo>
            {origen === "vincular" && (
              <Campo label="Venta pendiente de facturar">
                <Elegir
                  value={form.movimientoId ?? ""}
                  onChange={(e) => {
                    const m = d.ventas.find((m) => m.id === e.target.value);
                    patch({
                      movimientoId: m?.id ?? null,
                      clienteId: m?.clienteId ?? form.clienteId,
                      items: m ? itemsVenta(m.id) : [],
                      condicionVenta: m
                        ? (condicionVenta(
                            m.medioPago,
                          ) as EmitirInput["condicionVenta"])
                        : form.condicionVenta,
                    });
                  }}
                >
                  <option value="">Elegir venta…</option>
                  {d.ventas
                    .filter(
                      (v) => !form.clienteId || v.clienteId === form.clienteId,
                    )
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {fmtDate(v.fecha)} ·{" "}
                        {
                          d.clientes.find((c) => c.id === v.clienteId)
                            ?.razonSocial
                        }{" "}
                        · {v.id.slice(0, 8)}
                      </option>
                    ))}
                </Elegir>
              </Campo>
            )}
          </>
        )}
        {form.tipo !== "factura" && (
          <Campo label="Motivo">
            <Elegir
              value={form.motivo}
              onChange={(e) => patch({ motivo: e.target.value })}
            >
              <option value="">Elegir motivo…</option>
              {(form.tipo === "nc"
                ? [
                    "Devolución de mercadería",
                    "Error de facturación",
                    "Bonificación / descuento",
                    "Anulación de la venta",
                    "Otro",
                  ]
                : [
                    "Intereses por mora",
                    "Diferencia de precio",
                    "Gasto trasladado (flete, envío)",
                    "Otro",
                  ]
              ).map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Elegir>
          </Campo>
        )}
        {form.tipo === "nc" && (
          <Campo label="Alcance">
            <Elegir
              value={form.alcance}
              onChange={(e) =>
                patch({
                  alcance: e.target.value as EmitirInput["alcance"],
                  vuelveStock: false,
                  items:
                    e.target.value === "importe"
                      ? [
                          {
                            ...nuevoItem(),
                            descripcion: form.motivo || "Ajuste de factura",
                          },
                        ]
                      : form.facturaRefId
                        ? itemsFactura(form.facturaRefId)
                        : [],
                })
              }
            >
              <option value="total">Total</option>
              <option value="items">Por ítems</option>
              <option value="importe">Por importe</option>
            </Elegir>
          </Campo>
        )}
      </div>
      <h3 className="font-semibold">
        {form.tipo === "nc" ? "Importe a acreditar" : "Ítems"}
      </h3>
      {form.tipo === "nc" && form.alcance === "items" && form.facturaRefId && (
        <div className="space-y-2">
          {itemsFactura(form.facturaRefId).map((it, i) => (
            <label key={i} className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.items.some((f) =>
                  f.productoId
                    ? f.productoId === it.productoId
                    : f.descripcion === it.descripcion,
                )}
                onChange={(e) =>
                  patch({
                    items: e.target.checked
                      ? [...form.items, it]
                      : form.items.filter((f) =>
                          it.productoId
                            ? f.productoId !== it.productoId
                            : f.descripcion !== it.descripcion,
                        ),
                  })
                }
              />
              {it.descripcion}
            </label>
          ))}
        </div>
      )}
      <div className="space-y-3">
        {form.items.map((it, i) => (
          <Tarjeta
            key={i}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.5fr_80px_130px_130px_auto]"
          >
            {form.tipo !== "nc" && (!form.movimientoId || !it.productoId) ? (
              <Campo
                label={
                  form.tipo === "factura" && !form.movimientoId
                    ? "Producto, envío o concepto libre"
                    : "Envío o concepto libre"
                }
              >
                <Elegir
                  value={
                    tipoDeItem(it) === "ENVIO"
                      ? "__envio"
                      : (it.productoId ?? "")
                  }
                  onChange={(e) => {
                    if (e.target.value === "__envio") {
                      if (
                        form.items.some(
                          (x, j) => j !== i && tipoDeItem(x) === "ENVIO",
                        )
                      ) {
                        toast.error("Solo se admite un Envío por comprobante.");
                        return;
                      }
                      cambiarItem(i, {
                        ...itemEnvio({ envioCobradoBruto: 0 }),
                        cantidad: 1,
                      });
                      return;
                    }
                    const p = d.productos.find((p) => p.id === e.target.value);
                    cambiarItem(i, {
                      tipoItem: p ? "PRODUCTO" : "CONCEPTO_LIBRE",
                      productoId: p?.id ?? null,
                      descripcion: p?.nombre ?? "",
                      ...completarPrecio({
                        precioNeto: Number(p?.precio ?? 0),
                        ancla: "neto",
                      }),
                    });
                  }}
                >
                  <option value="">Concepto libre</option>
                  <option value="__envio">Envío</option>
                  {d.productos
                    .filter(() => form.tipo === "factura" && !form.movimientoId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre} · {p.stock} en stock
                      </option>
                    ))}
                </Elegir>
                {tipoDeItem(it) === "ENVIO" && (
                  <Elegir
                    aria-label="Transportista"
                    value={
                      TRANSPORTISTAS.find(
                        (t) => it.descripcion === `Envío – ${t}`,
                      ) ?? ""
                    }
                    onChange={(e) =>
                      cambiarItem(i, {
                        descripcion: e.target.value
                          ? `Envío – ${e.target.value}`
                          : "Envío",
                      })
                    }
                  >
                    <option value="">Transportista (opcional)</option>
                    {TRANSPORTISTAS.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </Elegir>
                )}
                {!it.productoId && tipoDeItem(it) !== "ENVIO" && (
                  <Input
                    placeholder="Descripción (ej.: Flete)"
                    value={it.descripcion}
                    onChange={(e) =>
                      cambiarItem(i, { descripcion: e.target.value })
                    }
                  />
                )}
              </Campo>
            ) : (
              <Campo label="Descripción">
                <Input
                  disabled={
                    (form.tipo === "nc" && form.alcance !== "importe") ||
                    Boolean(form.movimientoId)
                  }
                  value={it.descripcion}
                  onChange={(e) =>
                    cambiarItem(i, { descripcion: e.target.value })
                  }
                />
              </Campo>
            )}
            <Campo label="Cantidad">
              <MoneyInput
                value={it.cantidad}
                disabled={
                  tipoDeItem(it) === "ENVIO" ||
                  (Boolean(form.movimientoId) && Boolean(it.productoId)) ||
                  (form.tipo === "nc" && form.alcance === "total")
                }
                onChange={(n) => cambiarItem(i, { cantidad: n })}
              />
            </Campo>
            <Campo label="Neto / u">
              <MoneyInput
                value={it.precioNeto}
                disabled={
                  (Boolean(form.movimientoId) && Boolean(it.productoId)) ||
                  (form.tipo === "nc" && form.alcance !== "importe")
                }
                onChange={(n) =>
                  cambiarItem(
                    i,
                    completarPrecio({ precioNeto: n, ancla: "neto" }),
                  )
                }
              />
            </Campo>
            <Campo label="Con IVA / u">
              <MoneyInput
                value={it.precioBruto}
                disabled={
                  (Boolean(form.movimientoId) && Boolean(it.productoId)) ||
                  (form.tipo === "nc" && form.alcance !== "importe")
                }
                onChange={(n) =>
                  cambiarItem(
                    i,
                    completarPrecio({ precioBruto: n, ancla: "bruto" }),
                  )
                }
              />
            </Campo>
            {!it.productoId && form.tipo !== "nc" && (
              <Button
                variant="ghost"
                onClick={() => {
                  if (tipoDeItem(it) === "ENVIO" && form.movimientoId)
                    toast.warning(
                      `La venta tiene envío cobrado por ${fmtMoney(it.precioBruto)}. Si lo eliminás, el total puede no coincidir con lo pagado.`,
                    );
                  patch({ items: form.items.filter((_, j) => i !== j) });
                }}
              >
                ×
              </Button>
            )}
            {it.productoId &&
              form.tipo === "factura" &&
              !form.movimientoId &&
              it.cantidad >
                (d.productos.find((p) => p.id === it.productoId)?.stock ??
                  0) && (
                <p className="text-xs text-destructive sm:col-span-2">
                  Stock insuficiente.
                </p>
              )}
          </Tarjeta>
        ))}
      </div>
      {form.tipo !== "nc" && (
        <Button
          variant="outline"
          onClick={() => patch({ items: [...form.items, nuevoItem()] })}
        >
          + Producto / envío / concepto libre
        </Button>
      )}
      {form.tipo === "nc" &&
        form.alcance !== "importe" &&
        form.items.some((i) => i.productoId) && (
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.vuelveStock}
              onChange={(e) => patch({ vuelveStock: e.target.checked })}
            />
            La mercadería vuelve al stock (mismo lote)
          </label>
        )}
      <Campo
        label={
          form.tipo === "factura"
            ? "Observaciones (salen impresas)"
            : "Detalle del motivo (sale impreso)"
        }
      >
        <Input
          value={form.observaciones}
          onChange={(e) => patch({ observaciones: e.target.value })}
        />
      </Campo>
      <Tarjeta>
        <div className="flex flex-wrap justify-between gap-4 text-sm">
          <span>
            {form.tipo === "nc"
              ? "Nota de crédito"
              : form.tipo === "nd"
                ? "Nota de débito"
                : "Factura"}{" "}
            {letra}
          </span>
          <span>
            Neto{" "}
            {fmtMoney(
              form.tipo === "nc" && form.alcance === "total"
                ? importes.neto
                : imp.neto,
            )}
          </span>
          <span>
            IVA{" "}
            {fmtMoney(
              form.tipo === "nc" && form.alcance === "total"
                ? importes.iva
                : imp.iva,
            )}
          </span>
          <strong>Total {fmtMoney(total)}</strong>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          {form.tipo === "nc"
            ? "Ventas + IVA débito (Debe) / Deudores (Haber). Si ya se cobró, queda saldo a favor del cliente."
            : form.tipo === "nd"
              ? "Deudores (Debe) / Otros ingresos por ventas + IVA débito (Haber)."
              : form.movimientoId
                ? "Se vincula a la venta existente. El stock no vuelve a descontarse."
                : `${form.items.filter((i) => i.productoId).length} productos crean una venta en Movimientos. ${form.items.filter((i) => !i.productoId).length} conceptos libres no tocan stock.`}
        </p>
      </Tarjeta>
      {pdf && (
        <iframe
          src={pdf}
          title="Vista previa del comprobante"
          className="h-96 w-full rounded-lg border"
        />
      )}
      {confirmando ? (
        <Tarjeta className="border-primary">
          <h3 className="font-semibold">
            Confirmar emisión real ·{" "}
            {proximo
              ? `${String(proximo.puntoVenta).padStart(5, "0")}-${String(proximo.numero).padStart(8, "0")}`
              : ""}
          </h3>
          <p className="my-3 text-sm">
            {form.tipo === "nc" ? "NC" : form.tipo === "nd" ? "ND" : "Factura"}{" "}
            {letra} · {cli?.razonSocial} · {fmtMoney(total)}.<br />
            Se envía a{" "}
            {cli?.mailFacturacion ||
              cli?.mailContacto ||
              "Sin mail (cargar en Clientes)"}
            . Con CAE no se edita ni se borra: se corrige con nota de crédito.
          </p>
          <ul className="mb-3 space-y-1 text-sm">
            {form.items.map((i, n) => (
              <li key={n}>
                {i.cantidad} × {i.descripcion} ·{" "}
                {fmtMoney(i.cantidad * i.precioBruto)}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button disabled={pending} onClick={() => ejecutar(true)}>
              {pending ? "Emitiendo…" : "Confirmar y pedir CAE a ARCA"}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmando(false)}>
              Volver
            </Button>
          </div>
        </Tarjeta>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={
              pending || !form.clienteId || !form.items.length || total <= 0
            }
            onClick={() =>
              start(async () => {
                try {
                  setProximo(
                    await proximoComprobante(form.tipo, form.clienteId),
                  );
                  setConfirmando(true);
                } catch (e) {
                  toast.error(
                    e instanceof Error
                      ? e.message
                      : "No se pudo consultar ARCA.",
                  );
                }
              })
            }
          >
            Emitir{" "}
            {form.tipo === "factura"
              ? "factura"
              : form.tipo === "nc"
                ? "nota de crédito"
                : "nota de débito"}
          </Button>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => ejecutar(false)}
          >
            Guardar borrador
          </Button>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => void preview()}
          >
            Vista previa PDF
          </Button>
        </div>
      )}
    </div>
  );
}
export function FacturaModal({
  data,
  tipo,
  movimientoId,
  facturaRefId,
  borrador,
  open,
  onOpenChange,
}: {
  data: DatosFacturacion;
  tipo?: "factura" | "nc" | "nd";
  movimientoId?: string | null;
  facturaRefId?: string | null;
  borrador?: EmitirInput;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            {tipo === "nc"
              ? "Nueva nota de crédito"
              : tipo === "nd"
                ? "Nueva nota de débito"
                : "Nueva factura"}
          </DialogTitle>
          <DialogDescription>
            Productos y conceptos libres · importes netos o con IVA.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <FormularioFactura
            data={data}
            tipo={tipo}
            movimientoId={movimientoId}
            facturaRefId={facturaRefId}
            borrador={borrador}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
