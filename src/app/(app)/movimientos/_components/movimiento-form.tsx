"use client";
import { completarPrecio } from "@/features/afip/importes";
import { MoneyInput } from "@/components/gestion/money-input";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CamposExterna,
  erroresLocales,
  externaVacia,
  type DatosExterna,
} from "@/features/afip/_components/campos-externa";
import { subirPdfExterna } from "@/features/afip/_components/subir-pdf";
import {
  avisoTipoExterna,
  llevaFacturacion,
  tipoFacturaEsperado,
  type ComprobanteAlta,
} from "@/features/afip/schema";
import {
  importesComprobante,
  parPrecio,
  renglonBruto,
  renglonNeto,
  round2,
  type ItemPrecio,
  type PrecioAncla,
} from "@/features/afip/importes";
import {
  CONDICION_IVA_LABEL,
  fmtDoc,
  TIPO_LABEL as CLIENTE_TIPO_LABEL,
  tipoClienteEnum,
  type CondicionIva,
} from "@/features/clientes/schema";
import { crearMovimiento } from "@/features/movimientos/actions";
import type { ClienteActivo } from "@/features/movimientos/queries";
import {
  IMPACTO_LABEL,
  MEDIO_PAGO_LABEL,
  MEDIOS_PAGO,
  reglaDe,
  TIPO_LABEL,
  TIPOS_MANUAL,
  type MedioPago,
  type TipoManual,
} from "@/features/movimientos/schema";
import type { ProductoConPrecios } from "@/features/precios/queries";
import { IVA, TIPOS_CLIENTE_MAYORISTA } from "@/features/precios/schema";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

type Prod = { id: string; nombre: string; ppp: string; stock?: number };
type Cli = Pick<ClienteActivo, "id" | "nombre" | "tipo"> &
  Partial<ClienteActivo>;
type Lote = { id: string; nombre: string };

const NUEVO_CLI = "__new__";
/** Cliente genérico de la migración 0011 (D-37). */
const CONSUMIDOR_FINAL = "Consumidor final";

type CopiarDe = {
  tipo: TipoManual;
  clienteId: string;
  medioPago: string;
  observaciones: string;
  items: {
    productoId: string;
    cantidad: string;
    precio: string;
    bruto?: string;
    ancla?: PrecioAncla;
  }[];
};

const COMPROBANTE_OPCIONES: {
  k: ComprobanteAlta;
  titulo: string;
  sub: string;
}[] = [
  {
    k: "sistema",
    titulo: "Facturar desde el sistema",
    sub: "Queda pendiente; se emite después desde la lista, con confirmación (CAE, PDF y mail).",
  },
  {
    k: "externa",
    titulo: "Ya está facturada en ARCA",
    sub: 'Se emitió por Comprobantes en línea: se carga el número y "Facturar" no aparece.',
  },
  {
    k: "sin_comprobante",
    titulo: "No lleva comprobante",
    sub: "Suma en Reportes igual; en Contabilidad no genera IVA débito. Se puede revertir.",
  },
];

export function MovimientoForm({
  productos,
  clientes,
  lotes,
  precios,
  pre,
  copiarDe,
  puntoVentaSistema,
  consignado = [],
  plazoConsignacion = 30,
  prospectos = [],
}: {
  productos: Prod[];
  clientes: Cli[];
  lotes: Lote[];
  precios: ProductoConPrecios[];
  pre?: {
    tipo?: string;
    clienteId?: string;
    productoId?: string;
    cantidad?: string;
    /** Adenda v1.13: Tester / Presentación a un prospecto del seguimiento. */
    prospectoId?: string;
    /** Conversión "sin factura": la venta nace "No lleva comprobante". */
    comprobante?: string;
  };
  /** Prefill completo desde un movimiento con NC total ("cargar corregido"). */
  copiarDe?: CopiarDe;
  puntoVentaSistema: number;
  /** Pendiente consignado por cliente y producto (D-92: venta/devolución de consignación acotadas). */
  consignado?: { clienteId: string; productoId: string; pendientes: number }[];
  /** Plazo por defecto para rendir (adenda v1.12 §5). */
  plazoConsignacion?: number;
  /** Prospectos activos del seguimiento (destino de Tester / Presentación, D-96). */
  prospectos?: { id: string; nombre: string }[];
}) {
  const router = useRouter();
  const listaId = useId();
  const [tipo, setTipo] = useState<TipoManual>(
    copiarDe?.tipo ??
      ((TIPOS_MANUAL as readonly string[]).includes(pre?.tipo ?? "")
        ? (pre!.tipo as TipoManual)
        : "venta"),
  );
  const [tipoElegido, setTipoElegido] = useState(pre?.tipo !== "elegir");
  const regla = reglaDe(tipo);
  const esVenta = llevaFacturacion(tipo);
  const consumidorFinal = clientes.find(
    (c) => c.razonSocial === CONSUMIDOR_FINAL || c.nombre === CONSUMIDOR_FINAL,
  );

  const [fecha, setFecha] = useState(new Date().toISOString().slice(0, 10));
  const [rendirAntesDe, setRendirAntesDe] = useState("");
  const clienteInicial =
    copiarDe?.clienteId ||
    pre?.clienteId ||
    (esVenta ? (consumidorFinal?.id ?? "") : "");
  const [clienteId, setClienteId] = useState(clienteInicial);
  const [clienteTexto, setClienteTexto] = useState(
    clientes.find((c) => c.id === clienteInicial)?.nombre ?? "",
  );
  const [nuevoNombre, setNuevoNombre] = useState("");
  const [nuevoTipo, setNuevoTipo] = useState<string>("particular");
  const [medioPago, setMedioPago] = useState<MedioPago>(
    (copiarDe?.medioPago as MedioPago) || "efectivo",
  );
  const [loteId, setLoteId] = useState("");
  const [envio, setEnvio] = useState(
      completarPrecio({ precioBruto: 0, ancla: "bruto" }),
    ),
    [envioDesc, setEnvioDesc] = useState("");
  const [obs, setObs] = useState(copiarDe?.observaciones ?? "");
  const [comprobante, setComprobante] = useState<ComprobanteAlta>(
    pre?.comprobante === "sin_comprobante" ? "sin_comprobante" : "sistema",
  );
  const [prospectoId, setProspectoId] = useState(
    prospectos.some((p) => p.id === pre?.prospectoId) ? pre!.prospectoId! : "",
  );
  const vaAProspecto = tipo === "tester" || tipo === "presentacion";
  const [externa, setExterna] = useState<DatosExterna>(() => externaVacia());
  const [confirmaTipo, setConfirmaTipo] = useState(false);
  const [items, setItems] = useState<
    {
      key: string;
      productoId: string;
      cantidad: string;
      precio: string;
      /** Precio con IVA / u y cuál de los dos tipeó la persona (adenda v1.7 §2). */
      bruto: string;
      ancla: PrecioAncla;
      /** El precio vino de la sugerencia (no lo tocó la mano): se puede
       * recalcular si cambia el producto o el cliente. Se apaga apenas la
       * persona edita el campo a mano. */
      precioAuto: boolean;
    }[]
  >(
    copiarDe
      ? copiarDe.items.map((i) => ({
          key: crypto.randomUUID(),
          productoId: i.productoId,
          cantidad: i.cantidad,
          ...(i.ancla === "bruto" && i.bruto
            ? parPrecio("bruto", i.bruto)
            : parPrecio("neto", i.precio)),
          precioAuto: false,
        }))
      : [
          {
            key: crypto.randomUUID(),
            productoId: pre?.productoId ?? productos[0]?.id ?? "",
            cantidad: pre?.cantidad ?? "1",
            precio: "",
            bruto: "",
            ancla: "neto",
            precioAuto: true,
          },
        ],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogo, setDialogo] = useState<
    null | { tipo: "errores"; errores: string[] } | { tipo: "cero" }
  >(null);

  const prodById = useMemo(
    () => new Map(productos.map((p) => [p.id, p])),
    [productos],
  );
  const cli =
    clienteId && clienteId !== NUEVO_CLI
      ? clientes.find((c) => c.id === clienteId)
      : undefined;

  const precioMap = useMemo(
    () =>
      new Map(
        precios.map((p) => [
          p.productoId,
          {
            retail: p.retail ? Number(p.retail.precioNeto) : null,
            mayorista: p.mayorista ? Number(p.mayorista.precioNeto) : null,
          },
        ]),
      ),
    [precios],
  );

  const tipoClienteActual = () => {
    if (clienteId === NUEVO_CLI) return nuevoTipo;
    return clientes.find((c) => c.id === clienteId)?.tipo ?? null;
  };

  /** Precio sugerido (retail o mayorista según el tipo de cliente actual). */
  function precioSugerido(
    productoId: string,
    esMayorista: boolean,
  ): number | null {
    const entry = precioMap.get(productoId);
    if (!entry) return null;
    return esMayorista ? (entry.mayorista ?? entry.retail) : entry.retail;
  }

  /** Recalcula el precio de los ítems que siguen en modo "sugerido" (no
   * editados a mano) para el tipo de cliente actual. */
  function recalcularPreciosAuto(esMayorista: boolean) {
    setItems((is) =>
      is.map((i) => {
        if (!i.precioAuto || !i.productoId) return i;
        const sugerido = precioSugerido(i.productoId, esMayorista);
        return sugerido != null
          ? { ...i, ...parPrecio("neto", String(sugerido)) }
          : i;
      }),
    );
  }

  function elegirCliente(id: string) {
    setClienteId(id);
    if (!regla.pidePrecio) return;
    const tipoCli =
      id === NUEVO_CLI
        ? nuevoTipo
        : (clientes.find((c) => c.id === id)?.tipo ?? null);
    recalcularPreciosAuto(
      (TIPOS_CLIENTE_MAYORISTA as readonly string[]).includes(tipoCli ?? ""),
    );
  }

  /** Búsqueda por nombre de fantasía, razón social o CUIT (adenda v1.5 §4). */
  function onClienteTexto(v: string) {
    setClienteTexto(v);
    const t = v.trim().toLowerCase();
    const dig = t.replace(/\D/g, "");
    const exacto =
      clientes.find((c) => c.nombre.toLowerCase() === t) ??
      clientes.find((c) => (c.razonSocial ?? "").toLowerCase() === t) ??
      (dig.length >= 7
        ? clientes.find((c) => (c.docNumero ?? "") === dig)
        : undefined);
    if (exacto) elegirCliente(exacto.id);
    else if (clienteId !== NUEVO_CLI) setClienteId("");
  }

  // Stock disponible en depósito (solo tipos que restan del depósito).
  const restaDeposito = regla.deposito === "resta";
  const faltantes = restaDeposito
    ? items
        .map((it) => {
          const p = prodById.get(it.productoId);
          const pedido = items
            .filter((x) => x.productoId === it.productoId)
            .reduce((a, x) => a + Math.abs(Number(x.cantidad) || 0), 0);
          return p && p.stock != null && pedido > p.stock
            ? { p, pedido }
            : null;
        })
        .filter(
          (x, i, arr) => x && arr.findIndex((y) => y?.p.id === x.p.id) === i,
        )
    : [];

  // D-92: venta/devolución de consignación acotadas a lo consignado a ese cliente.
  const esDeConsig = regla.consig === "vender" || regla.consig === "devolver";
  const consigCli =
    esDeConsig && cli ? consignado.filter((c) => c.clienteId === cli.id) : null;
  const pendienteDe = (productoId: string) =>
    consigCli
      ?.filter((c) => c.productoId === productoId)
      .reduce((a, c) => a + c.pendientes, 0) ?? 0;
  const excedidosConsig = consigCli
    ? [...new Set(items.map((i) => i.productoId))]
        .map((pid) => ({
          p: prodById.get(pid),
          pendiente: pendienteDe(pid),
          pedido: items
            .filter((x) => x.productoId === pid)
            .reduce((a, x) => a + Math.abs(Number(x.cantidad) || 0), 0),
        }))
        .filter((x) => x.p && x.pedido > x.pendiente)
    : [];
  const plazoSugerido = (() => {
    const d = new Date(
      `${fecha || new Date().toISOString().slice(0, 10)}T12:00:00Z`,
    );
    d.setUTCDate(d.getUTCDate() + plazoConsignacion);
    return d.toISOString().slice(0, 10);
  })();

  const condIva = (cli?.condicionIva ?? "consumidor_final") as CondicionIva;
  const tipoFact = tipoFacturaEsperado(cli?.condicionIva);
  const riSinDomicilio =
    cli?.condicionIva === "responsable_inscripto" && !cli.tieneDomicilio;
  const avisoExterna = cli
    ? avisoTipoExterna(externa.tipoComprobante, cli.condicionIva, cli.nombre)
    : null;
  /** Campo de precio "principal" (foco por defecto, adenda v1.7 §2): con IVA salvo RI. */
  const campoPrincipal: PrecioAncla =
    cli?.condicionIva === "responsable_inscripto" ? "neto" : "bruto";

  const resumen = useMemo(() => {
    let costo = 0;
    const precios: ItemPrecio[] = [];
    for (const it of items) {
      const q = Math.abs(Number(it.cantidad) || 0);
      const ppp = Number(prodById.get(it.productoId)?.ppp ?? 0);
      if (regla.impacto === "ingreso")
        precios.push({
          cantidad: q,
          precioNeto: Number(it.precio) || 0,
          precioBruto: Number(it.bruto) || 0,
          ancla: it.ancla,
        });
      if (regla.generaCosto && regla.deposito !== "no") costo += q * ppp;
      if (regla.consig === "vender") costo += q * ppp;
    }
    // Neto = suma de renglones netos (Reportes); "con IVA" e IVA según la factura que corresponde (§3).
    const ing = round2(precios.reduce((a, p) => a + renglonNeto(p), 0));
    const imp = importesComprobante(tipoFact, precios);
    const conComprobante = esVenta && comprobante !== "sin_comprobante";
    return {
      ing,
      costo,
      conIva: esVenta ? imp.total : round2(ing * IVA),
      ivaDebito: conComprobante ? imp.iva : 0,
      contribucion: ing - costo,
    };
  }, [items, prodById, regla, esVenta, comprobante, tipoFact]);

  function setItem(key: string, patch: Partial<(typeof items)[number]>) {
    setItems((is) => is.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }

  /** Validaciones al crear (§4): las que bloquean van a un diálogo "Revisá estos puntos". */
  function validar(): string[] {
    const e: string[] = [];
    if (!tipoElegido) e.push("Elegí el tipo de movimiento.");
    if (esVenta && !clienteId)
      e.push(
        'Una venta necesita cliente. Si no está identificado, elegí "Consumidor final".',
      );
    if (clienteId === NUEVO_CLI && !nuevoNombre.trim())
      e.push("Poné el nombre del cliente nuevo.");
    if (
      !items.length ||
      items.some((it) => tipo !== "ajuste" && !(Number(it.cantidad) > 0))
    )
      e.push("Cada ítem necesita cantidad mayor a 0.");
    for (const f of faltantes)
      if (f)
        e.push(
          `Stock insuficiente de ${f.p.nombre}: quedan ${fmtNumber(f.p.stock ?? 0)} u.`,
        );
    if (consigCli && !consigCli.length)
      e.push(
        `${cli?.nombre ?? "El cliente"} no tiene mercadería en consignación.`,
      );
    for (const x of excedidosConsig)
      e.push(
        `${x.p!.nombre}: ${cli?.nombre ?? "el cliente"} tiene ${x.pendiente} u consignadas y cargaste ${x.pedido}.`,
      );
    if (regla.consig === "entregar" && rendirAntesDe && rendirAntesDe < fecha)
      e.push("El plazo para rendir no puede ser anterior a la entrega.");
    if (esVenta && comprobante === "externa") {
      e.push(...erroresLocales(externa));
      if (Number(externa.puntoVenta) === puntoVentaSistema)
        e.push(
          `El punto de venta ${String(puntoVentaSistema).padStart(5, "0")} es el del sistema: revisá el número.`,
        );
      if (avisoExterna && !confirmaTipo)
        e.push(`${avisoExterna} Si es así, marcá "Es correcto igual".`);
    }
    return e;
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errores = validar();
    if (errores.length) {
      setDialogo({ tipo: "errores", errores });
      return;
    }
    if (esVenta && resumen.ing === 0) {
      setDialogo({ tipo: "cero" });
      return;
    }
    void crear();
  }

  async function crear() {
    setDialogo(null);
    setSaving(true);
    setError(null);
    let pdfPath: string | null = null;
    if (esVenta && comprobante === "externa" && externa.pdf) {
      try {
        pdfPath = await subirPdfExterna(externa.pdf);
      } catch (err) {
        setSaving(false);
        const m =
          err instanceof Error ? err.message : "No se pudo subir el PDF.";
        setError(m);
        toast.error(m);
        return;
      }
    }
    const usarNuevo = clienteId === NUEVO_CLI;
    const res = await crearMovimiento({
      tipo,
      fecha,
      rendirAntesDe:
        regla.consig === "entregar" ? rendirAntesDe || plazoSugerido : "",
      clienteId: usarNuevo ? "__new__" : clienteId || "",
      prospectoId: vaAProspecto ? prospectoId : "",
      nuevoCliente:
        usarNuevo && nuevoNombre.trim()
          ? {
              nombre: nuevoNombre.trim(),
              tipo: nuevoTipo as (typeof tipoClienteEnum)[number],
            }
          : undefined,
      medioPago: regla.pideMedioPago ? medioPago : null,
      loteId: tipo === "ajuste" ? loteId || "" : "",
      observaciones: obs || "",
      envioCobradoBruto: esVenta ? envio.precioBruto : 0,
      envioDescripcion: esVenta ? envioDesc : null,
      items: items.map((i) => ({
        productoId: i.productoId,
        cantidad: Number(i.cantidad || 0),
        precioNeto: regla.pidePrecio ? Number(i.precio || 0) : undefined,
        precioBruto: regla.pidePrecio && i.bruto ? Number(i.bruto) : undefined,
        precioAncla: regla.pidePrecio ? i.ancla : undefined,
      })),
      ...(esVenta
        ? {
            comprobante,
            externa:
              comprobante === "externa"
                ? {
                    tipoComprobante: externa.tipoComprobante,
                    puntoVenta: externa.puntoVenta,
                    numero: externa.numero,
                    fechaEmision: externa.fechaEmision,
                    confirmaTipo,
                    pdfPath,
                  }
                : undefined,
          }
        : {}),
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      toast.error(res.error);
      return;
    }
    toast.success(
      !esVenta
        ? `${TIPO_LABEL[tipo]} registrada.`
        : comprobante === "sistema"
          ? 'Venta creada · pendiente de facturar (tocá "Facturar" cuando quieras emitirla).'
          : comprobante === "externa"
            ? "Venta creada con factura externa."
            : "Venta creada sin comprobante.",
    );
    router.push("/movimientos");
    router.refresh();
  }

  const prodItems = productos
    .filter((p) => !consigCli || consigCli.some((c) => c.productoId === p.id))
    .map((p) => ({ label: p.nombre, value: p.id }));

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="grid gap-1.5">
          <Label className="text-xs">Tipo *</Label>
          <Select
            items={TIPOS_MANUAL.filter((t) => t !== "ajuste").map((t) => ({
              label: TIPO_LABEL[t],
              value: t,
            }))}
            value={tipoElegido ? tipo : null}
            onValueChange={(v) => {
              const nuevo = (v as TipoManual) ?? "venta";
              setTipo(nuevo);
              setTipoElegido(true);
              // Venta: default "Consumidor final" (D-37); el resto arranca sin cliente.
              const def =
                llevaFacturacion(nuevo) && reglaDe(nuevo).tercero !== "ninguno"
                  ? (consumidorFinal ?? null)
                  : null;
              setClienteId(def?.id ?? "");
              setClienteTexto(def?.nombre ?? "");
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Elegí el tipo" />
            </SelectTrigger>
            <SelectContent>
              {TIPOS_MANUAL.filter((t) => t !== "ajuste").map((t) => (
                <SelectItem key={t} value={t}>
                  {TIPO_LABEL[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label className="text-xs">Fecha *</Label>
          <Input
            type="date"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
          />
        </div>
        {regla.pideMedioPago ? (
          <div className="grid gap-1.5">
            <Label className="text-xs">Medio de pago *</Label>
            <Select
              items={MEDIOS_PAGO.map((m) => ({
                label: MEDIO_PAGO_LABEL[m],
                value: m,
              }))}
              value={medioPago}
              onValueChange={(v) =>
                setMedioPago((v as MedioPago) ?? "efectivo")
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MEDIOS_PAGO.map((m) => (
                  <SelectItem key={m} value={m}>
                    {MEDIO_PAGO_LABEL[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-[11px] text-muted-foreground">
              Con el módulo Cobranzas pasa a &ldquo;Cobrado ahora / Pendiente de
              cobro&rdquo;.
            </span>
          </div>
        ) : null}
      </div>

      {regla.tercero !== "ninguno" ? (
        <div className="space-y-2">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5 sm:col-span-1">
              <Label className="text-xs">
                {regla.tercero === "cliente_req" ? (
                  <>
                    Cliente <span className="text-destructive">*</span>
                  </>
                ) : (
                  <>
                    Cliente / destino{" "}
                    <span className="font-normal text-muted-foreground">
                      (opcional)
                    </span>
                  </>
                )}
              </Label>
              {clienteId === NUEVO_CLI ? (
                <Input
                  value="＋ Cliente nuevo"
                  readOnly
                  className="bg-muted/40"
                />
              ) : (
                <>
                  <Input
                    list={listaId}
                    placeholder="Nombre de fantasía, razón social o CUIT…"
                    value={clienteTexto}
                    onChange={(e) => onClienteTexto(e.target.value)}
                  />
                  <datalist id={listaId}>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.nombre}>
                        {[
                          c.razonSocial !== c.nombre ? c.razonSocial : null,
                          c.docNumero
                            ? fmtDoc(c.docTipo ?? "", c.docNumero)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </option>
                    ))}
                  </datalist>
                </>
              )}
            </div>
            {clienteId === NUEVO_CLI ? (
              <>
                <div className="grid gap-1.5">
                  <Label className="text-xs">Nombre del cliente nuevo *</Label>
                  <Input
                    value={nuevoNombre}
                    onChange={(e) => setNuevoNombre(e.target.value)}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label className="text-xs">Tipo *</Label>
                  <Select
                    items={tipoClienteEnum.map((t) => ({
                      label: CLIENTE_TIPO_LABEL[t],
                      value: t,
                    }))}
                    value={nuevoTipo}
                    onValueChange={(v) => {
                      const t = v ?? "particular";
                      setNuevoTipo(t);
                      if (!regla.pidePrecio) return;
                      recalcularPreciosAuto(
                        (TIPOS_CLIENTE_MAYORISTA as readonly string[]).includes(
                          t,
                        ),
                      );
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {tipoClienteEnum.map((t) => (
                        <SelectItem key={t} value={t}>
                          {CLIENTE_TIPO_LABEL[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            ) : vaAProspecto && prospectos.length ? (
              <div className="grid gap-1.5">
                <Label className="text-xs">
                  Prospecto del seguimiento{" "}
                  <span className="font-normal text-muted-foreground">
                    (opcional)
                  </span>
                </Label>
                <select
                  className="h-9 w-full rounded-lg border bg-background px-2 text-sm"
                  value={prospectoId}
                  onChange={(e) => setProspectoId(e.target.value)}
                >
                  <option value="">— ninguno —</option>
                  {prospectos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          {/* Chips del cliente: condición IVA + tipo de factura, condición de pago, doc y mail. */}
          {clienteId === NUEVO_CLI ? (
            <p className="text-xs text-muted-foreground">
              Alta rápida: completá los datos fiscales en Clientes antes de
              facturar.{" "}
              <button
                type="button"
                className="underline"
                onClick={() => {
                  setClienteId("");
                  setClienteTexto("");
                }}
              >
                Volver a buscar
              </button>
            </p>
          ) : cli ? (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Badge
                variant={
                  cli.condicionIva === "responsable_inscripto"
                    ? "default"
                    : "secondary"
                }
              >
                {CONDICION_IVA_LABEL[condIva]} · Fact. {tipoFact}
              </Badge>
              <Badge variant="secondary">
                {cli.condicionPago === "cta_cte"
                  ? `Cuenta corriente${cli.plazoDias ? ` · ${cli.plazoDias} d` : ""}`
                  : "Contado"}
              </Badge>
              {cli.docNumero ? (
                <span className="text-muted-foreground">
                  {fmtDoc(cli.docTipo ?? "", cli.docNumero)}
                </span>
              ) : null}
              {cli.mail ? (
                <span className="text-muted-foreground">· {cli.mail}</span>
              ) : (
                <span className="text-destructive">· sin mail</span>
              )}
            </div>
          ) : clienteTexto.trim() ? (
            <p className="text-xs">
              <span className="text-destructive">
                No coincide con ningún cliente.
              </span>{" "}
              <button
                type="button"
                className="font-medium text-primary underline"
                onClick={() => {
                  setNuevoNombre(clienteTexto.trim());
                  elegirCliente(NUEVO_CLI);
                }}
              >
                Crear cliente nuevo
              </button>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {esVenta
                ? 'Si la venta no tiene cliente identificado, dejá "Consumidor final".'
                : "Buscá por nombre de fantasía, razón social o CUIT."}
            </p>
          )}
        </div>
      ) : null}

      {regla.consig === "entregar" ? (
        <div className="grid max-w-xs gap-1.5">
          <Label className="text-xs">
            Rendir antes de ({plazoConsignacion} días por defecto)
          </Label>
          <Input
            type="date"
            value={rendirAntesDe || plazoSugerido}
            onChange={(e) => setRendirAntesDe(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Al guardar se genera el remito (lo ves en Consignaciones).
          </p>
        </div>
      ) : null}

      {consigCli && !consigCli.length ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          ⚠️ {cli?.nombre} no tiene mercadería en consignación. Para rendir una
          visita completa usá <b>Consignaciones → Rendir</b>.
        </p>
      ) : null}

      {tipo === "ajuste" ? (
        <div className="grid max-w-xs gap-1.5">
          <Label className="text-xs">Lote (para ajustes que suman stock)</Label>
          <Select
            items={lotes.map((l) => ({ label: l.nombre, value: l.id }))}
            value={loteId || null}
            onValueChange={(v) => setLoteId(v ?? "")}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="—" />
            </SelectTrigger>
            <SelectContent>
              {lotes.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.nombre}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="rounded-lg border bg-muted/30 p-3 text-sm">
        <span className="text-xs font-semibold uppercase text-muted-foreground">
          Impacto en el reporte:
        </span>{" "}
        <Badge variant="secondary">{IMPACTO_LABEL[regla.impacto]}</Badge>
      </div>

      {esVenta ? (
        <div className="space-y-3 rounded-lg border p-4">
          <h2 className="flex items-baseline justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
            Comprobante
            <span className="font-normal normal-case tracking-normal text-muted-foreground">
              define el estado de facturación de esta venta
            </span>
          </h2>
          <div className="grid gap-2 sm:grid-cols-3">
            {COMPROBANTE_OPCIONES.map((o) => (
              <label
                key={o.k}
                className={cn(
                  "flex cursor-pointer gap-2 rounded-lg border p-3",
                  comprobante === o.k
                    ? "border-primary bg-primary/5"
                    : "bg-muted/20",
                )}
              >
                <input
                  type="radio"
                  name="comprobante"
                  className="mt-1"
                  checked={comprobante === o.k}
                  onChange={() => setComprobante(o.k)}
                />
                <span>
                  <b className="block text-sm">{o.titulo}</b>
                  <span className="text-xs text-muted-foreground">{o.sub}</span>
                </span>
              </label>
            ))}
          </div>

          {comprobante === "externa" ? (
            <>
              <CamposExterna
                datos={externa}
                onChange={setExterna}
                puntoVentaSistema={puntoVentaSistema}
              />
              {avisoExterna ? (
                <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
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
              ) : null}
            </>
          ) : null}

          {/* Cartel que anticipa el resultado. */}
          {cli ? (
            comprobante === "sistema" ? (
              <p
                className={cn(
                  "rounded-md border px-3 py-2 text-xs",
                  riSinDomicilio
                    ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
                    : "bg-muted/30",
                )}
              >
                {riSinDomicilio ? "⚠️ " : "🧾 "}Se emitirá{" "}
                <b>Factura {tipoFact}</b> a {cli.nombre} (
                {CONDICION_IVA_LABEL[condIva]}) por{" "}
                <b>{fmtMoney(resumen.conIva)}</b> (neto {fmtMoney(resumen.ing)}{" "}
                + IVA {fmtMoney(resumen.ivaDebito)}).
                {riSinDomicilio ? (
                  <>
                    {" "}
                    <b>Falta el domicilio fiscal</b>: la venta se puede crear,
                    pero no va a dejar facturar hasta completarlo en Clientes.
                  </>
                ) : null}
                {!cli.mail ? (
                  <>
                    {" "}
                    No tiene mail: la factura va a quedar &ldquo;Sin
                    mail&rdquo;.
                  </>
                ) : null}
              </p>
            ) : comprobante === "externa" ? (
              <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
                🧾 {cli.nombre} es {CONDICION_IVA_LABEL[condIva]}: corresponde{" "}
                <b>Factura {tipoFact}</b>. Contabilidad registra el IVA débito
                igual que una factura del sistema.
              </p>
            ) : (
              <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
                🗂 Sin comprobante: ingreso neto {fmtMoney(resumen.ing)} en
                Reportes; en Contabilidad <b>no genera IVA débito</b>. Se puede
                volver a pendiente desde la lista.
              </p>
            )
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Ítems</h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setItems((is) => [
                ...is,
                {
                  key: crypto.randomUUID(),
                  productoId: productos[0]?.id ?? "",
                  cantidad: "1",
                  precio: "",
                  bruto: "",
                  ancla: "neto",
                  precioAuto: true,
                },
              ])
            }
          >
            Agregar ítem
          </Button>
        </div>
        <div
          className={cn(
            "hidden gap-2 text-[11px] font-semibold uppercase text-muted-foreground sm:grid",
            regla.pidePrecio
              ? "sm:grid-cols-[1fr_6rem_6rem_8rem_7rem_7rem_auto]"
              : "sm:grid-cols-[1fr_6rem_6rem_auto]",
          )}
        >
          <span>Producto</span>
          <span className="text-right">
            {consigCli ? "Consignado" : "Stock disp."}
          </span>
          <span>Cantidad</span>
          {regla.pidePrecio ? (
            <>
              <span>Precio neto / u</span>
              <span>Con IVA / u</span>
              <span className="text-right">
                Subtotal {tipoFact === "A" || !esVenta ? "neto" : "con IVA"}
              </span>
            </>
          ) : null}
          <span />
        </div>
        {items.map((it, idx) => {
          const p = prodById.get(it.productoId);
          const pedido = items
            .filter((x) => x.productoId === it.productoId)
            .reduce((a, x) => a + Math.abs(Number(x.cantidad) || 0), 0);
          const sinStock = consigCli
            ? pedido > pendienteDe(it.productoId)
            : restaDeposito && p?.stock != null && pedido > p.stock;
          const ip: ItemPrecio = {
            cantidad: Math.abs(Number(it.cantidad) || 0),
            precioNeto: Number(it.precio) || 0,
            precioBruto: Number(it.bruto) || 0,
            ancla: it.ancla,
          };
          const subtotal =
            tipoFact === "A" || !esVenta ? renglonNeto(ip) : renglonBruto(ip);
          return (
            <div
              key={it.key}
              className={cn(
                "grid items-center gap-2",
                regla.pidePrecio
                  ? "sm:grid-cols-[1fr_6rem_6rem_8rem_7rem_7rem_auto]"
                  : "sm:grid-cols-[1fr_6rem_6rem_auto]",
              )}
            >
              <Select
                items={prodItems}
                value={it.productoId || null}
                onValueChange={(v) => {
                  const productoId = v ?? "";
                  const esMayorista = (
                    TIPOS_CLIENTE_MAYORISTA as readonly string[]
                  ).includes(tipoClienteActual() ?? "");
                  const sugerido =
                    regla.pidePrecio && it.precioAuto && productoId
                      ? precioSugerido(productoId, esMayorista)
                      : null;
                  setItem(it.key, {
                    productoId,
                    ...(sugerido != null
                      ? parPrecio("neto", String(sugerido))
                      : {}),
                  });
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Producto" />
                </SelectTrigger>
                <SelectContent>
                  {prodItems.map((pi) => (
                    <SelectItem key={pi.value} value={pi.value}>
                      {pi.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span
                className={cn(
                  "text-right text-xs tabular-nums",
                  sinStock
                    ? "font-semibold text-destructive"
                    : "text-muted-foreground",
                )}
                title={
                  consigCli
                    ? "Pendiente en el cliente"
                    : restaDeposito
                      ? "Stock en depósito"
                      : "No baja del depósito"
                }
              >
                {consigCli
                  ? `${fmtNumber(pendienteDe(it.productoId))} u`
                  : restaDeposito && p?.stock != null
                    ? `${fmtNumber(p.stock)} u`
                    : "—"}
              </span>
              <Input
                type="number"
                step="1"
                placeholder={tipo === "ajuste" ? "± cant." : "Cantidad"}
                value={it.cantidad}
                onChange={(e) => setItem(it.key, { cantidad: e.target.value })}
              />
              {regla.pidePrecio ? (
                <>
                  {/* Los dos son editables: el que se tipea manda (ancla) y el otro se deriva (v1.7 §2). */}
                  <Input
                    type="number"
                    step="any"
                    placeholder="Neto / u"
                    autoFocus={
                      idx === 0 && !copiarDe && campoPrincipal === "neto"
                    }
                    className={cn(
                      it.ancla !== "neto" && "text-muted-foreground",
                    )}
                    title={
                      it.ancla === "neto"
                        ? "Precio tipeado (manda)"
                        : "Derivado del precio con IVA"
                    }
                    value={it.precio}
                    onChange={(e) =>
                      setItem(it.key, {
                        ...parPrecio("neto", e.target.value),
                        precioAuto: false,
                      })
                    }
                  />
                  <Input
                    type="number"
                    step="any"
                    placeholder="Con IVA / u"
                    autoFocus={
                      idx === 0 && !copiarDe && campoPrincipal === "bruto"
                    }
                    className={cn(
                      it.ancla !== "bruto" && "text-muted-foreground",
                    )}
                    title={
                      it.ancla === "bruto"
                        ? "Precio tipeado (manda)"
                        : "Derivado del neto"
                    }
                    value={it.bruto}
                    onChange={(e) =>
                      setItem(it.key, {
                        ...parPrecio("bruto", e.target.value),
                        precioAuto: false,
                      })
                    }
                  />
                  <span className="text-right text-sm tabular-nums">
                    {subtotal ? fmtMoney(subtotal) : "—"}
                  </span>
                </>
              ) : null}
              {items.length > 1 ? (
                <button
                  type="button"
                  className="text-xs text-destructive underline"
                  onClick={() =>
                    setItems((is) => is.filter((x) => x.key !== it.key))
                  }
                >
                  Quitar {idx + 1}
                </button>
              ) : (
                <span />
              )}
            </div>
          );
        })}
        {regla.pidePrecio ? (
          <p className="text-[11px] text-muted-foreground">
            Se puede cargar el neto o el precio con IVA (lo que paga el
            cliente): el que escribís manda y el otro se calcula. En Factura B /
            C el renglón va con IVA y el total es la suma de los renglones.
          </p>
        ) : null}
      </div>

      <div className="grid gap-1.5">
        {esVenta && (
          <section className="mb-4 rounded-xl border p-4">
            <h3 className="mb-3 font-semibold">Envío cobrado al cliente</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs">
                Descripción
                <Input
                  value={envioDesc}
                  onChange={(e) => setEnvioDesc(e.target.value)}
                />
              </label>
              <label className="text-xs">
                Envío neto
                <MoneyInput
                  value={envio.precioNeto}
                  onChange={(n) =>
                    setEnvio(completarPrecio({ precioNeto: n, ancla: "neto" }))
                  }
                />
              </label>
              <label className="text-xs">
                Envío con IVA
                <MoneyInput
                  value={envio.precioBruto}
                  onChange={(n) =>
                    setEnvio(
                      completarPrecio({ precioBruto: n, ancla: "bruto" }),
                    )
                  }
                />
              </label>
            </div>
          </section>
        )}
        <Label className="text-xs">Observaciones</Label>
        <Textarea
          rows={2}
          value={obs}
          onChange={(e) => setObs(e.target.value)}
        />
      </div>

      {/* Avisos: condición de pago (avisa, no bloquea — D-28) y stock (bloquea). */}
      <div className="space-y-2">
        {regla.pideMedioPago &&
        cli &&
        medioPago === "credito" &&
        cli.condicionPago === "contado" ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            ⚠️ <b>{cli.nombre} es cliente de contado</b> y estás cargando la
            venta a cuenta corriente. El sistema no lo impide: solo avisa. Si
            pasa seguido, cambiá su condición de pago en Clientes.
          </p>
        ) : null}
        {regla.pideMedioPago &&
        cli &&
        cli.condicionPago === "cta_cte" &&
        medioPago !== "credito" ? (
          <p className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
            ℹ️ {cli.nombre} tiene cuenta corriente
            {cli.plazoDias ? ` a ${cli.plazoDias} días` : ""}, pero esta venta
            se cobra por {MEDIO_PAGO_LABEL[medioPago].toLowerCase()}. Está bien,
            solo para que lo veas.
          </p>
        ) : null}
        {faltantes.map((f) =>
          f ? (
            <p
              key={f.p.id}
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              ⛔ <b>Stock insuficiente</b>: quedan {fmtNumber(f.p.stock ?? 0)} u
              de {f.p.nombre} y cargaste {fmtNumber(f.pedido)}.
            </p>
          ) : null,
        )}
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
        {esVenta ? (
          <>
            <span>
              Ingreso neto: <b>{fmtMoney(resumen.ing)}</b>
            </span>
            <span className="text-muted-foreground">
              con IVA (lo que paga el cliente):{" "}
              <b className="text-foreground">{fmtMoney(resumen.conIva)}</b>
            </span>
            <span className="text-muted-foreground">
              IVA débito:{" "}
              <b className="text-foreground">
                {comprobante === "sin_comprobante"
                  ? "—"
                  : fmtMoney(resumen.ivaDebito)}
              </b>
            </span>
            <span>
              Costo (PPP): <b>{fmtMoney(resumen.costo)}</b>
            </span>
            <span>
              Contribución:{" "}
              <b
                className={
                  resumen.contribucion < 0 ? "text-destructive" : undefined
                }
              >
                {fmtMoney(resumen.contribucion)}
              </b>
            </span>
          </>
        ) : (
          <>
            {regla.impacto === "ingreso" ? (
              <span>
                Ingreso neto: <b>{fmtMoney(resumen.ing)}</b>
              </span>
            ) : null}
            <span>
              Costo (PPP): <b>{fmtMoney(resumen.costo)}</b>
            </span>
          </>
        )}
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? "Creando…" : "Crear movimiento"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => router.push("/movimientos")}
        >
          Cancelar
        </Button>
        {esVenta ? (
          <span className="text-xs text-muted-foreground">
            La factura nunca se emite desde acá: siempre es un paso aparte, con
            confirmación.
          </span>
        ) : null}
      </div>

      <Dialog
        open={dialogo !== null}
        onOpenChange={(o) => !o && setDialogo(null)}
      >
        <DialogContent className="sm:max-w-md">
          {dialogo?.tipo === "errores" ? (
            <>
              <DialogHeader>
                <DialogTitle>Revisá estos puntos</DialogTitle>
              </DialogHeader>
              <ul className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {dialogo.errores.map((e, i) => (
                  <li key={i}>⛔ {e}</li>
                ))}
              </ul>
              <DialogFooter>
                <Button onClick={() => setDialogo(null)}>Volver</Button>
              </DialogFooter>
            </>
          ) : dialogo?.tipo === "cero" ? (
            <>
              <DialogHeader>
                <DialogTitle>¿Es una venta a $ 0?</DialogTitle>
                <DialogDescription>
                  No cargaste precio. Si es un regalo, una muestra o una
                  presentación comercial, conviene registrarlo como{" "}
                  <b>Presentación</b>: baja stock y va a gasto comercial, sin
                  inflar las unidades vendidas ni dejar una venta sin cobrar.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button variant="outline" onClick={() => setDialogo(null)}>
                  Volver
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    setTipo("presentacion");
                    setDialogo(null);
                  }}
                >
                  Cambiar a Presentación
                </Button>
                <Button onClick={() => void crear()}>Sí, es venta a $ 0</Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </form>
  );
}
