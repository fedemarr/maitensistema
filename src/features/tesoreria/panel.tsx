"use client";

import { Fecha } from "@/components/gestion/fecha";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  Landmark,
  ArrowLeftRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Campo, Elegir, Tarjeta, Grid } from "@/components/gestion/primitives";
import { MoneyInput } from "@/components/gestion/money-input";
import { fmtMoney } from "@/lib/format";
import type { DatosTesoreria } from "./queries";
import {
  calcularDocumento,
  hoy,
  sumarDias,
  etiquetaDocumento,
  type DocumentoInput,
  type ComprobanteInput,
  type MovimientoDineroInput,
  importesProveedor,
} from "./schema";
import * as actions from "./actions";
import { AdjuntoProveedor } from "./adjunto";
import { sugerenciaTexto } from "./lib/sugerencias";
type Result = { ok: boolean; error?: string };
export function TesoreriaPanel({
  data: d,
  editable,
  admin,
}: {
  data: DatosTesoreria;
  editable: boolean;
  admin: boolean;
}) {
  const [reimputando, setReimputando] = useState<string | null>(null),
    [reemplazo, setReemplazo] = useState<string | null>(null);
  const params = useSearchParams(),
    router = useRouter();
  const [vista, setVista] = useState(params.get("vista") ?? "home"),
    [tab, setTab] = useState("pendientes"),
    [modal, setModal] = useState(params.get("accion") ?? ""),
    [tercero, setTercero] = useState(params.get("tercero") ?? ""),
    [fecha, setFecha] = useState(hoy()),
    [imps, setImps] = useState<Record<string, number>>({}),
    [medios, setMedios] = useState([
      { cuentaId: d.cuentas[0]?.id ?? "", importe: 0, referencia: "" },
    ]),
    [diferencia, setDiferencia] = useState("abierta"),
    [credito, setCredito] = useState(0),
    [comisionIva, setComisionIva] = useState(false),
    [confirmar, setConfirmar] = useState(false),
    [descripcion, setDescripcion] = useState("");
  const [cuenta, setCuenta] = useState(
      d.cuentas.find((c) => c.tipo === "BANCO")?.id ?? "",
    ),
    [sistemaSel, setSistemaSel] = useState(""),
    [extractoSel, setExtractoSel] = useState(""),
    [contra, setContra] = useState(""),
    [regla, setRegla] = useState(false),
    [importe, setImporte] = useState(0),
    [destino, setDestino] = useState(""),
    [saldoControl, setSaldoControl] = useState(0),
    [desde, setDesde] = useState(""),
    [hasta, setHasta] = useState(hoy());
  const [fact, setFact] = useState<ComprobanteInput>({
    proveedorId: tercero,
    rubroId: "",
    tipo: "A",
    numero: "",
    fechaEmision: hoy(),
    vencimiento: hoy(),
    periodoDevengado: hoy().slice(0, 7),
    importe: 0,
    alicuotaIva: 21,
  });
  const [manual, setManual] = useState([
    { cuentaId: "", debe: 0, haber: 0 },
    { cuentaId: "", debe: 0, haber: 0 },
  ]);
  const [pending, start] = useTransition();
  function run(fn: () => Promise<Result>, close = true) {
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) {
          toast.error(r.error ?? "No se pudo completar.");
          return;
        }
        toast.success("Operación registrada.");
        if (close) setModal("");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "No se pudo completar.");
      }
    });
  }
  function abrir(tipo: string, id = "", facturaId = "", monto = 0) {
    setModal(tipo);
    setReimputando(null);
    setTercero(id);
    setImps(facturaId ? { [facturaId]: monto } : {});
    setMedios([
      {
        cuentaId: d.cuentas.find((c) => c.tipo === "BANCO")?.id ?? "",
        importe: monto,
        referencia: "",
      },
    ]);
    setDiferencia("abierta");
    setConfirmar(false);
    setCredito(0);
  }
  const esRecibo = modal === "recibo",
    pago = modal === "orden_pago",
    lista = (esRecibo ? d.ventas : d.compras).filter(
      (f) => f.terceroId === tercero,
    ),
    terceros = esRecibo
      ? d.clientes.map((c) => ({
          id: c.id,
          nombre: c.nombreFantasia || c.razonSocial,
        }))
      : d.proveedores.map((p) => ({
          id: p.id,
          nombre: p.nombreFantasia || p.nombre,
        })),
    prov = d.proveedores.find((p) => p.id === tercero);
  const recibido = medios.reduce((a, m) => a + m.importe, 0),
    imputado = Object.values(imps).reduce((a, n) => a + n, 0);
  let calc = { aplicado: 0, aCuenta: 0, ajuste: 0 };
  try {
    calc = calcularDocumento(
      recibido,
      imputado,
      esRecibo ? "recibo" : "orden_pago",
      diferencia,
      credito,
    );
  } catch {}
  const saldoCredito =
    (esRecibo
      ? Number(d.creditosNc.find((c) => c.clienteId === tercero)?.importe ?? 0)
      : 0) +
    d.documentos
      .filter(
        (doc) =>
          (doc.tipo === (esRecibo ? "recibo" : "orden_pago") ||
            (esRecibo && doc.tipo === "devolucion_cliente")) &&
          doc.terceroId === tercero &&
          doc.estado === "confirmado",
      )
      .reduce(
        (a, doc) => a + Number(doc.aCuenta) - Number(doc.creditoUsado),
        0,
      );
  const movs = d.sistema.filter(
      (m) =>
        m.cuentaId === cuenta &&
        !m.excluido &&
        (!desde || m.fecha >= desde) &&
        m.fecha <= hasta,
    ),
    ext = d.extracto.filter(
      (e) =>
        e.cuentaId === cuenta &&
        (!desde || e.fecha >= desde) &&
        e.fecha <= hasta,
    ),
    seleccion = d.extracto.find((e) => e.id === extractoSel),
    actual = d.cuentas.find((c) => c.id === cuenta);
  const pendientesCobro = d.ventas.reduce((a, f) => a + f.pendiente, 0),
    pendientesPago = d.compras.reduce((a, f) => a + f.pendiente, 0);
  const lbl = (id: string | null) =>
    d.clientes.find((c) => c.id === id)?.razonSocial ??
    d.proveedores.find((p) => p.id === id)?.nombre ??
    "—";
  function abrirFactura(id = "") {
    const p = d.proveedores.find((p) => p.id === id);
    setFact({
      ...fact,
      proveedorId: id,
      rubroId: p?.rubroHabitualId ?? "",
      tipo: p && p.condicionIva !== "responsable_inscripto" ? "C" : "A",
      vencimiento: sumarDias(fecha, p?.plazoDias ?? 0),
    });
    setReemplazo(null);
    setModal("factura_proveedor");
  }
  function guardarDoc() {
    const payload: DocumentoInput = {
      tipo: esRecibo ? "recibo" : "orden_pago",
      terceroId: tercero,
      fecha,
      descripcion,
      imputaciones: lista
        .filter((f) => (imps[f.id] ?? 0) > 0)
        .map((f) => ({
          id: f.id,
          clase: f.clase as "factura" | "movimiento" | "proveedor",
          importe: imps[f.id],
        })),
      medios: medios.filter((m) => m.importe > 0),
      diferenciaTipo: diferencia as DocumentoInput["diferenciaTipo"],
      comisionIva,
      creditoUsado: credito,
      confirmarSaldo: confirmar,
    };
    run(() =>
      reimputando
        ? actions.reimputarDocumento(reimputando, payload.imputaciones)
        : actions.confirmarDocumento(payload, extractoSel || undefined),
    );
  }
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {vista !== "home" && (
            <button
              className="mb-2 text-sm text-muted-foreground hover:underline"
              onClick={() => {
                setVista("home");
                setTab("pendientes");
              }}
            >
              ← Tesorería
            </button>
          )}
          <h1 className="text-2xl font-semibold">
            {vista === "home"
              ? "Tesorería"
              : vista === "cobranzas"
                ? "Cobranzas"
                : vista === "pagos"
                  ? "Pagos a proveedores"
                  : "Banco y conciliación"}
          </h1>
          <p className="text-sm text-muted-foreground">
            Dónde está la plata, quién nos debe y a quién le debemos.
          </p>
        </div>
        {vista === "banco" && (
          <Button variant="outline" render={<Link href="/config/reglas-conciliacion" />}>
            Configuración · reglas de conciliación
          </Button>
        )}
        {editable && vista === "cobranzas" && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              onClick={() => setModal("devolucion_cliente")}
            >
              Devolver saldo a favor
            </Button>
            <Button onClick={() => abrir("recibo")}>Nuevo recibo</Button>
          </div>
        )}
        {editable && vista === "pagos" && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => abrirFactura()}>
              Cargar factura
            </Button>
            <Button onClick={() => abrir("orden_pago")}>
              Nueva orden de pago
            </Button>
          </div>
        )}
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {d.cuentas
          .filter((c) => ["CAJA", "BANCO", "MP"].includes(c.tipo))
          .map((c) => (
            <Tarjeta key={c.id}>
              <p className="flex gap-2 text-sm text-muted-foreground">
                <Wallet size={16} />
                {c.nombre}
              </p>
              <p className="mt-2 text-2xl font-semibold">{fmtMoney(c.saldo)}</p>
            </Tarjeta>
          ))}
        <Tarjeta>
          <p className="text-sm text-muted-foreground">Total disponible</p>
          <p className="mt-2 text-2xl font-semibold text-primary">
            {fmtMoney(
              d.cuentas
                .filter((c) => ["CAJA", "BANCO", "MP"].includes(c.tipo))
                .reduce((a, c) => a + c.saldo, 0),
            )}
          </p>
        </Tarjeta>
      </div>
      {vista === "home" ? (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            {[
              {
                id: "cobranzas",
                title: "Cobranzas",
                icon: ArrowDownLeft,
                total: pendientesCobro,
                n: d.ventas.length,
                text: "Facturas pendientes, recibos y saldos a favor.",
              },
              {
                id: "pagos",
                title: "Pagos a proveedores",
                icon: ArrowUpRight,
                total: pendientesPago,
                n: d.compras.length,
                text: "Comprobantes, vencimientos y órdenes de pago.",
              },
              {
                id: "banco",
                title: "Banco y conciliación",
                icon: Landmark,
                total: 0,
                n: d.extracto.filter((e) => !e.movimientoId).length,
                text: "Importá el extracto, cruzá movimientos y registrá lo que falta.",
              },
            ].map((v) => (
              <Tarjeta key={v.id} className="flex flex-col gap-4">
                <v.icon className="text-primary" />
                <h2 className="text-lg font-semibold">{v.title}</h2>
                <p className="grow text-sm text-muted-foreground">{v.text}</p>
                <p className="text-sm font-medium">
                  {v.n}{" "}
                  {v.id === "banco"
                    ? "líneas pendientes de cruzar"
                    : `comprobantes · ${fmtMoney(v.total)}`}
                </p>
                <Button
                  onClick={() => {
                    setVista(v.id);
                    setTab("pendientes");
                  }}
                >
                  Abrir
                </Button>
              </Tarjeta>
            ))}
          </div>
          <Tarjeta>
            <h2 className="mb-4 font-semibold">
              Movimientos de dinero sin cliente ni proveedor
            </h2>
            <div className="flex flex-wrap gap-3">
              {editable &&
                ["otro_ingreso", "otro_egreso", "transferencia"].map((t) => (
                  <Button
                    variant="outline"
                    key={t}
                    onClick={() => {
                      setModal(t);
                      setImporte(0);
                      setDescripcion("");
                      setConfirmar(false);
                    }}
                  >
                    <ArrowLeftRight size={15} />
                    {t === "otro_ingreso"
                      ? "Otro ingreso"
                      : t === "otro_egreso"
                        ? "Otro egreso"
                        : "Transferir entre cuentas"}
                  </Button>
                ))}
              {admin && (
                <Button variant="outline" onClick={() => setModal("apertura")}>
                  Asiento manual / apertura
                </Button>
              )}
            </div>
          </Tarjeta>
        </>
      ) : vista === "cobranzas" || vista === "pagos" ? (
        <>
          <p className="text-xs text-muted-foreground">
            {vista === "cobranzas"
              ? "Venta → Factura → Recibo → Conciliación"
              : "Factura del proveedor → Orden de pago → Conciliación"}
          </p>
          <div className="flex gap-2 border-b pb-3">
            {[
              "pendientes",
              "documentos",
              ...(vista === "pagos" ? ["comprobantes"] : []),
            ].map((t) => (
              <Button
                key={t}
                variant={tab === t ? "default" : "ghost"}
                onClick={() => setTab(t)}
              >
                {t === "pendientes"
                  ? "Pendientes de " + (vista === "pagos" ? "pago" : "cobro")
                  : t === "documentos"
                    ? vista === "pagos"
                      ? "Órdenes de pago"
                      : "Recibos emitidos"
                    : "Comprobantes de proveedor"}
              </Button>
            ))}
          </div>
          {tab === "pendientes" ? (
            <Grid
              rows={vista === "cobranzas" ? d.ventas : d.compras}
              columns={[
                { title: "Fecha", value: (r) => r.fecha, render:r=><Fecha value={r.fecha}/> },
                {
                  title: vista === "cobranzas" ? "Cliente" : "Proveedor",
                  value: (r) => r.nombre,
                },
                { title: "Comprobante", value: (r) => r.numero },
                {
                  title: "Total",
                  value: (r) => Number(r.total),
                  render: (r) => fmtMoney(Number(r.total)),
                },
                {
                  title: "Pendiente",
                  value: (r) => r.pendiente,
                  render: (r) => <strong>{fmtMoney(r.pendiente)}</strong>,
                },
                {
                  title: "Vence",
                  value: (r) => r.vence,
                  render: (r) => (
                    <span
                      className={
                        r.vence < hoy() ? "text-destructive font-medium" : ""
                      }
                    >
                      {r.vence}
                    </span>
                  ),
                },
                {
                  title: "Acción",
                  value: () => "",
                  render: (r) =>
                    editable && (
                      <Button
                        size="sm"
                        onClick={() =>
                          abrir(
                            vista === "cobranzas" ? "recibo" : "orden_pago",
                            r.terceroId,
                            r.id,
                            r.pendiente,
                          )
                        }
                      >
                        {vista === "cobranzas" ? "Cobrar" : "Pagar"}
                      </Button>
                    ),
                },
              ]}
            />
          ) : tab === "comprobantes" ? (
            <Grid
              rows={d.comprobantes}
              columns={[
                { title: "Fecha", value: (r) => r.fechaEmision, render:r=><Fecha value={r.fechaEmision}/> },
                { title: "Proveedor", value: (r) => lbl(r.proveedorId) },
                { title: "Comprobante", value: (r) => `${r.tipo} ${r.numero}` },
                { title: "Devengado", value: (r) => r.periodoDevengado },
                {
                  title: "Total",
                  value: (r) => Number(r.total),
                  render: (r) => fmtMoney(Number(r.total)),
                },
                {
                  title: "Estado",
                  value: (r) =>
                    r.estado === "anulado" ? "Anulado" : r.estadoPago,
                },
                {
                  title: "Acciones",
                  value: () => "",
                  render: (r) => (
                    <div className="flex gap-2">
                      {editable &&
                        r.sinRespaldoFiscal &&
                        r.estado !== "anulado" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setReemplazo(r.id);
                              setFact({
                                proveedorId: r.proveedorId,
                                rubroId: r.rubroId,
                                tipo: "A",
                                numero: "",
                                fechaEmision: hoy(),
                                vencimiento: r.vencimiento,
                                periodoDevengado: r.periodoDevengado,
                                importe: Number(r.neto),
                                alicuotaIva: 21,
                              });
                              setModal("factura_proveedor");
                            }}
                          >
                            Llegó la factura
                          </Button>
                        )}
                      {r.pdfPath && (
                        <a
                          target="_blank"
                          href={`/api/tesoreria/comprobantes/${r.id}/pdf`}
                        >
                          PDF
                        </a>
                      )}
                      {editable && r.estado !== "anulado" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const m = window.prompt("Motivo de anulación:");
                            if (m)
                              run(
                                () =>
                                  actions.anularComprobanteProveedor(r.id, m),
                                false,
                              );
                          }}
                        >
                          Anular
                        </Button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          ) : (
            <Grid
              rows={d.documentos.filter(
                (doc) =>
                  doc.tipo ===
                    (vista === "cobranzas" ? "recibo" : "orden_pago") ||
                  (vista === "cobranzas" && doc.tipo === "devolucion_cliente"),
              )}
              columns={[
                {
                  title: "Número",
                  value: (r) => etiquetaDocumento(r.tipo, r.numero),
                },
                { title: "Fecha", value: (r) => r.fecha, render:r=><Fecha value={r.fecha}/> },
                { title: "Tercero", value: (r) => lbl(r.terceroId) },
                {
                  title: "Total",
                  value: (r) => Number(r.total),
                  render: (r) => fmtMoney(Number(r.total)),
                },
                { title: "Estado", value: (r) => r.estado },
                {
                  title: "Conciliación",
                  value: (r) => {
                    const ms = d.sistema.filter((m) => m.documentoId === r.id);
                    return ms.every(
                      (m) =>
                        m.extractoLineaId ||
                        d.cuentas.find((c) => c.id === m.cuentaId)?.tipo ===
                          "CAJA",
                    )
                      ? "Conciliado / Caja"
                      : "Pendiente";
                  },
                },
                {
                  title: "Acciones",
                  value: () => "",
                  render: (r) => (
                    <div className="flex flex-wrap gap-2">
                      {editable &&
                        r.estado === "confirmado" &&
                        r.tipo !== "devolucion_cliente" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              abrir(r.tipo, r.terceroId ?? "");
                              setReimputando(r.id);
                              setMedios(
                                d.sistema
                                  .filter(
                                    (m) =>
                                      m.documentoId === r.id && !m.excluido,
                                  )
                                  .map((m) => ({
                                    cuentaId: m.cuentaId,
                                    importe: Math.abs(Number(m.importe)),
                                    referencia: m.referencia ?? "",
                                  })),
                              );
                            }}
                          >
                            Reimputar
                          </Button>
                        )}
                      <a
                        href={`/api/tesoreria/documentos/${r.id}/pdf`}
                        target="_blank"
                        className="underline"
                      >
                        PDF
                      </a>
                      {editable && r.estado === "confirmado" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const m = window.prompt(
                              "Motivo obligatorio. Se genera un contraasiento:",
                            );
                            if (m)
                              run(
                                () => actions.anularDocumento(r.id, m),
                                false,
                              );
                          }}
                        >
                          Anular
                        </Button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <Campo label="Cuenta">
              <Elegir
                value={cuenta}
                onChange={(e) => setCuenta(e.target.value)}
              >
                {d.cuentas
                  .filter((c) => ["BANCO", "TARJETA"].includes(c.tipo))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
              </Elegir>
            </Campo>
            <Campo label="Desde">
              <Input
                type="date"
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
              />
            </Campo>
            <Campo label="Hasta">
              <Input
                type="date"
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
              />
            </Campo>
            {editable && (
              <>
                <label className="cursor-pointer rounded-lg border px-3 py-2 text-sm">
                  Importar XLS / XLSX / CSV
                  <input
                    className="hidden"
                    type="file"
                    accept=".xls,.xlsx,.csv"
                    disabled={pending}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        const fd = new FormData();
                        fd.set("archivo", f);
                        run(() => actions.importarExtracto(cuenta, fd), false);
                      }
                      e.target.value = "";
                    }}
                  />
                </label>
                <Button
                  variant="outline"
                  onClick={() => {
                    setModal("linea_manual");
                    setImporte(0);
                  }}
                >
                  Cargar línea manual
                </Button>
                <Button
                  disabled={pending}
                  onClick={() =>
                    run(() => actions.cruzarAutomaticamente(cuenta), false)
                  }
                >
                  Cruzar automáticamente
                </Button>
              </>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            Saldo contable: {fmtMoney(actual?.saldo ?? 0)} ·{" "}
            {ext.filter((e) => !e.movimientoId).length} líneas de extracto
            pendientes · {movs.filter((m) => !m.extractoLineaId).length}{" "}
            movimientos del sistema sin cruzar.
          </p>
          <div className="grid gap-5 xl:grid-cols-2">
            <Tarjeta>
              <h2 className="mb-4 font-semibold">Sistema</h2>
              <div className="max-h-[480px] overflow-auto">
                {movs.map((m) => (
                  <button
                    type="button"
                    key={m.id}
                    disabled={Boolean(m.extractoLineaId)}
                    onClick={() => setSistemaSel(m.id)}
                    className={`mb-2 w-full rounded-lg border p-3 text-left text-sm ${m.extractoLineaId ? "bg-green-50 dark:bg-green-950" : sistemaSel === m.id ? "border-primary bg-primary/10" : ""}`}
                  >
                    <span className="flex justify-between gap-3">
                      <span>
                        {m.fecha} · {m.descripcion}
                      </span>
                      <strong>{fmtMoney(Number(m.importe))}</strong>
                    </span>
                    <small>
                      {m.extractoLineaId ? "✓ Cruzado" : "Pendiente de cruzar"}
                    </small>
                  </button>
                ))}
                {!movs.length && (
                  <p className="text-muted-foreground">
                    Sin movimientos en este período.
                  </p>
                )}
              </div>
            </Tarjeta>
            <Tarjeta>
              <h2 className="mb-4 font-semibold">Extracto</h2>
              <div className="max-h-[480px] overflow-auto">
                {ext.map((e) => (
                  <button
                    type="button"
                    key={e.id}
                    disabled={Boolean(e.movimientoId)}
                    onClick={() => {
                      setExtractoSel(e.id);
                      const codigo = sugerenciaTexto(e.descripcion),
                        r = d.reglas.find(
                          (r) =>
                            r.activa &&
                            (r.codigo === e.codigo ||
                              (r.patron &&
                                e.descripcion
                                  .toUpperCase()
                                  .includes(r.patron.toUpperCase()))),
                        );
                      setContra(
                        r?.cuentaContableId ??
                          d.plan.find((c) => c.codigo === codigo)?.id ??
                          "",
                      );
                    }}
                    className={`mb-2 w-full rounded-lg border p-3 text-left text-sm ${e.movimientoId ? "bg-green-50 dark:bg-green-950" : extractoSel === e.id ? "border-primary bg-primary/10" : ""}`}
                  >
                    <span className="flex justify-between gap-3">
                      <span>
                        {e.fecha} · {e.codigo} · {e.descripcion}
                      </span>
                      <strong>{fmtMoney(Number(e.importe))}</strong>
                    </span>
                    <small>
                      {e.movimientoId
                        ? "✓ Cruzado"
                        : e.cuit
                          ? `CUIT ${e.cuit}`
                          : "Pendiente de registrar"}
                    </small>
                  </button>
                ))}
                {!ext.length && (
                  <p className="text-muted-foreground">
                    Importá el extracto para empezar.
                  </p>
                )}
              </div>
            </Tarjeta>
          </div>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={pending || !sistemaSel || !extractoSel}
                onClick={() =>
                  run(
                    () =>
                      actions.conciliarSeleccionados(
                        sistemaSel,
                        extractoSel,
                        (() => {
                          const m = d.sistema.find((m) => m.id === sistemaSel),
                            e = d.extracto.find((e) => e.id === extractoSel);
                          return Boolean(
                            m &&
                            e &&
                            Math.abs(Number(m.importe) - Number(e.importe)) >
                              0.005 &&
                            window.confirm(
                              `Los importes difieren en ${fmtMoney(Number(e.importe) - Number(m.importe))}. ¿Registrar la diferencia y cruzar?`,
                            ),
                          );
                        })(),
                      ),
                    false,
                  )
                }
              >
                Conciliar seleccionados
              </Button>
              {seleccion && !seleccion.movimientoId && (
                <>
                  <Elegir
                    value={contra}
                    onChange={(e) => setContra(e.target.value)}
                    className="max-w-xs"
                  >
                    <option value="">Cuenta para registrar lo que falta</option>
                    {d.plan.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.codigo} · {c.nombre}
                      </option>
                    ))}
                  </Elegir>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={regla}
                      onChange={(e) => setRegla(e.target.checked)}
                    />
                    Guardar como regla
                  </label>
                  <Button
                    disabled={pending || !contra}
                    onClick={() =>
                      run(
                        () =>
                          actions.registrarDesdeExtracto(
                            extractoSel,
                            contra,
                            regla,
                          ),
                        false,
                      )
                    }
                  >
                    Registrar
                  </Button>
                  {(seleccion.codigo === "515" ||
                    seleccion.codigo === "654" ||
                    seleccion.cuit === "30718696905") && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        const mp = d.cuentas.find((c) => c.tipo === "MP"),
                          tarjeta = d.cuentas.find((c) => c.tipo === "TARJETA"),
                          inversion = d.cuentas.find(
                            (c) => c.tipo === "INVERSIONES",
                          );
                        const saliendo = Number(seleccion.importe) < 0;
                        setCuenta(
                          seleccion.cuit === "30718696905"
                            ? (mp?.id ?? cuenta)
                            : seleccion.codigo === "654" && !saliendo
                              ? (inversion?.id ?? cuenta)
                              : cuenta,
                        );
                        setDestino(
                          seleccion.codigo === "515"
                            ? (tarjeta?.id ?? "")
                            : seleccion.codigo === "654" && saliendo
                              ? (inversion?.id ?? "")
                              : cuenta,
                        );
                        setImporte(Math.abs(Number(seleccion.importe)));
                        setFecha(seleccion.fecha);
                        setDescripcion(seleccion.descripcion);
                        setModal("transferencia");
                      }}
                    >
                      Proponer pase entre cuentas propias
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    onClick={() => {
                      const esCobro = Number(seleccion.importe) > 0,
                        t = esCobro
                          ? d.clientes.find(
                              (c) =>
                                c.docNumero?.replace(/\D/g, "") ===
                                  seleccion.cuit ||
                                seleccion.descripcion
                                  .toLowerCase()
                                  .includes(c.razonSocial.toLowerCase()),
                            )
                          : d.proveedores.find(
                              (p) =>
                                p.cuit?.replace(/\D/g, "") === seleccion.cuit ||
                                seleccion.descripcion
                                  .toLowerCase()
                                  .includes(p.nombre.toLowerCase()),
                            );
                      abrir(esCobro ? "recibo" : "orden_pago", t?.id ?? "");
                      if (t) {
                        let resto = Math.abs(Number(seleccion.importe));
                        const fifo = (esCobro ? d.ventas : d.compras)
                            .filter((f) => f.terceroId === t.id)
                            .sort((a, b) => a.vence.localeCompare(b.vence)),
                          imp: Record<string, number> = {};
                        for (const f of fifo) {
                          const n = Math.min(resto, f.pendiente);
                          if (n > 0) imp[f.id] = n;
                          resto -= n;
                        }
                        setImps(imp);
                      }
                      setFecha(seleccion.fecha);
                      setMedios([
                        {
                          cuentaId: cuenta,
                          importe: Math.abs(Number(seleccion.importe)),
                          referencia: seleccion.descripcion,
                        },
                      ]);
                    }}
                  >
                    Crear recibo / OP
                  </Button>
                </>
              )}
            </div>
          )}
          <Tarjeta>
            <h2 className="mb-3 font-semibold">Puntos de control</h2>
            <div className="mb-4 flex flex-wrap items-end gap-3">
              <Campo label="Conciliado hasta">
                <Input
                  type="date"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                />
              </Campo>
              <Campo label="Saldo final del extracto">
                <MoneyInput value={saldoControl} onChange={setSaldoControl} />
              </Campo>
              {editable && (
                <Button
                  disabled={pending}
                  onClick={() =>
                    run(
                      () =>
                        actions.marcarPuntoControl(cuenta, fecha, saldoControl),
                      false,
                    )
                  }
                >
                  Marcar conciliado
                </Button>
              )}
            </div>
            {d.puntos
              .filter((p) => p.cuentaId === cuenta)
              .map((p) => (
                <div
                  key={p.id}
                  className="flex justify-between border-t py-2 text-sm"
                >
                  <span>
                    {p.fecha} · {fmtMoney(Number(p.saldo))} · {p.estado}
                  </span>
                  {admin && p.estado === "cerrado" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        run(() => actions.reabrirPunto(p.id), false)
                      }
                    >
                      Reabrir
                    </Button>
                  )}
                </div>
              ))}
          </Tarjeta>
        </>
      )}
      <Dialog
        open={Boolean(modal)}
        onOpenChange={(o) => {
          if (!o) setModal("");
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              {esRecibo
                ? "Nuevo recibo"
                : pago
                  ? "Nueva orden de pago"
                  : modal === "factura_proveedor"
                    ? "Cargar factura de proveedor"
                    : modal === "apertura"
                      ? "Asiento manual / apertura"
                      : modal === "transferencia"
                        ? "Transferir entre cuentas"
                        : modal === "otro_ingreso"
                          ? "Otro ingreso"
                          : "Otro egreso"}
            </DialogTitle>
            <DialogDescription>
              Revisá los importes y el asiento antes de confirmar.
            </DialogDescription>
          </DialogHeader>
          {esRecibo || pago ? (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <Campo label={esRecibo ? "Cliente" : "Proveedor"}>
                  <Elegir
                    value={tercero}
                    onChange={(e) => {
                      setTercero(e.target.value);
                      setImps({});
                    }}
                  >
                    <option value="">Seleccionar…</option>
                    {terceros.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.nombre}
                      </option>
                    ))}
                  </Elegir>
                </Campo>
                <Campo label="Fecha">
                  <Input
                    type="date"
                    value={fecha}
                    onChange={(e) => setFecha(e.target.value)}
                  />
                </Campo>
              </div>
              {pago && prov && (
                <div className="rounded-lg bg-muted p-3 text-sm">
                  Banco: {prov.banco || "Sin dato"} · CBU:{" "}
                  {prov.cbu || "Sin dato"} · Alias: {prov.alias || "Sin dato"}
                  <br />
                  Titular: {prov.titular || "Sin dato"}
                  {prov.titular &&
                    prov.titular.toLowerCase() !==
                      prov.nombre.toLowerCase() && (
                      <p className="text-amber-700">
                        El titular difiere de la razón social. Verificá antes de
                        transferir.
                      </p>
                    )}
                </div>
              )}
              <div>
                <h3 className="mb-2 font-semibold">Facturas con saldo</h3>
                {lista.map((f) => (
                  <div
                    key={f.id}
                    className="grid grid-cols-[1fr_auto_120px] items-center gap-3 border-t py-3 text-sm"
                  >
                    <div>
                      {f.numero}
                      <small className="block text-muted-foreground">
                        Vence {f.vence} · Pendiente {fmtMoney(f.pendiente)}
                      </small>
                    </div>
                    <label className="flex gap-2">
                      <input
                        type="checkbox"
                        checked={imps[f.id] === f.pendiente}
                        onChange={(e) =>
                          setImps({
                            ...imps,
                            [f.id]: e.target.checked ? f.pendiente : 0,
                          })
                        }
                      />
                      Total
                    </label>
                    <MoneyInput
                      aria-label={`Imputar ${f.numero}`}
                      value={imps[f.id] ?? 0}
                      onChange={(n) => setImps({ ...imps, [f.id]: n })}
                    />
                  </div>
                ))}
                {!lista.length && (
                  <p className="p-3 text-sm text-muted-foreground">
                    Sin facturas pendientes. Podés registrar un pago a cuenta.
                  </p>
                )}
              </div>
              <h3 className="font-semibold">
                Por dónde {esRecibo ? "entró" : "sale"} la plata
              </h3>
              {medios.map((m, i) => (
                <div
                  key={i}
                  className="grid gap-2 sm:grid-cols-[1fr_140px_1fr_auto]"
                >
                  <Elegir
                    aria-label="Cuenta"
                    value={m.cuentaId}
                    onChange={(e) =>
                      setMedios(
                        medios.map((v, j) =>
                          j === i ? { ...v, cuentaId: e.target.value } : v,
                        ),
                      )
                    }
                  >
                    {d.cuentas
                      .filter(
                        (c) =>
                          c.activa &&
                          (pago ||
                            !["TARJETA", "INVERSIONES"].includes(c.tipo)),
                      )
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nombre}
                        </option>
                      ))}
                  </Elegir>
                  <MoneyInput
                    aria-label="Importe del medio"
                    value={m.importe}
                    onChange={(n) =>
                      setMedios(
                        medios.map((v, j) =>
                          j === i ? { ...v, importe: n } : v,
                        ),
                      )
                    }
                  />
                  <Input
                    placeholder="Referencia opcional"
                    value={m.referencia}
                    onChange={(e) =>
                      setMedios(
                        medios.map((v, j) =>
                          j === i ? { ...v, referencia: e.target.value } : v,
                        ),
                      )
                    }
                  />
                  <Button
                    variant="ghost"
                    onClick={() => setMedios(medios.filter((_, j) => j !== i))}
                  >
                    ×
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                onClick={() =>
                  setMedios([
                    ...medios,
                    {
                      cuentaId: d.cuentas[0]?.id ?? "",
                      importe: 0,
                      referencia: "",
                    },
                  ])
                }
              >
                + Agregar cuenta
              </Button>
              {saldoCredito > 0 && (
                <Campo
                  label={`Usar saldo a cuenta (disponible ${fmtMoney(saldoCredito)})`}
                >
                  <MoneyInput value={credito} onChange={setCredito} />
                </Campo>
              )}
              {recibido + credito < imputado && (
                <>
                  <Campo label="Diferencia">
                    <Elegir
                      value={diferencia}
                      onChange={(e) => setDiferencia(e.target.value)}
                    >
                      <option value="abierta">Dejar pendiente</option>
                      {esRecibo ? (
                        <>
                          <option value="comision">
                            Comisión Mercado Pago / Tienda Nube
                          </option>
                          <option value="redondeo">Redondeo / descuento</option>
                        </>
                      ) : (
                        <option value="descuento">
                          Descuento obtenido / redondeo
                        </option>
                      )}
                    </Elegir>
                  </Campo>
                  {diferencia === "comision" && (
                    <label className="flex gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={comisionIva}
                        onChange={(e) => setComisionIva(e.target.checked)}
                      />
                      La comisión incluye IVA crédito 21 %
                    </label>
                  )}
                </>
              )}
              <Tarjeta>
                <h3 className="mb-2 font-semibold">Vista previa del asiento</h3>
                {medios.map((m, i) => (
                  <p key={i} className="flex justify-between text-sm">
                    <span>
                      {d.cuentas.find((c) => c.id === m.cuentaId)?.nombre} (
                      {esRecibo ? "Debe" : "Haber"})
                    </span>
                    <span>{fmtMoney(m.importe)}</span>
                  </p>
                ))}
                {calc.ajuste > 0 && (
                  <p className="text-sm">
                    {diferencia}: {fmtMoney(calc.ajuste)}
                  </p>
                )}
                <p className="mt-2 flex justify-between border-t pt-2 font-medium">
                  <span>
                    {esRecibo
                      ? "Deudores por ventas (Haber)"
                      : "Proveedores (Debe)"}
                  </span>
                  <span>{fmtMoney(recibido + calc.ajuste)}</span>
                </p>
                <p className="mt-2 text-sm text-muted-foreground">
                  Imputado: {fmtMoney(calc.aplicado)} · A cuenta:{" "}
                  {fmtMoney(calc.aCuenta)} · Retenciones: no aplica por ahora.
                </p>
              </Tarjeta>
              {pago &&
                medios.some((m) => {
                  const c = d.cuentas.find((c) => c.id === m.cuentaId);
                  return c && c.tipo !== "TARJETA" && c.saldo < m.importe;
                }) && (
                  <label className="flex gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                    <input
                      type="checkbox"
                      checked={confirmar}
                      onChange={(e) => setConfirmar(e.target.checked)}
                    />
                    El saldo registrado no alcanza. Confirmo continuar.
                  </label>
                )}
              <Button
                disabled={pending || !tercero || recibido + credito <= 0}
                onClick={guardarDoc}
              >
                {reimputando
                  ? "Confirmar reimputación"
                  : `Confirmar ${esRecibo ? "recibo" : "orden de pago"}`}
              </Button>
            </div>
          ) : modal === "factura_proveedor" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo label="Proveedor">
                <Elegir
                  value={fact.proveedorId}
                  onChange={(e) => {
                    const p = d.proveedores.find(
                      (p) => p.id === e.target.value,
                    );
                    setFact({
                      ...fact,
                      proveedorId: e.target.value,
                      rubroId: p?.rubroHabitualId ?? "",
                      tipo:
                        p && p.condicionIva !== "responsable_inscripto"
                          ? "C"
                          : "A",
                      vencimiento: sumarDias(
                        fact.fechaEmision,
                        p?.plazoDias ?? 0,
                      ),
                    });
                  }}
                >
                  <option value="">Elegir proveedor</option>
                  {d.proveedores
                    .filter((p) => p.activo)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                </Elegir>
                <Link href="/proveedores/nuevo" className="text-xs underline">
                  Alta de proveedor
                </Link>
              </Campo>
              <Campo label="Concepto / Rubro">
                <Elegir
                  value={fact.rubroId}
                  onChange={(e) =>
                    setFact({ ...fact, rubroId: e.target.value })
                  }
                >
                  <option value="">Elegir concepto</option>
                  {d.rubros
                    .filter((r) => r.activo)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nombre} ·{" "}
                        {
                          d.plan.find((c) => c.id === r.cuentaContableId)
                            ?.codigo
                        }
                      </option>
                    ))}
                </Elegir>
              </Campo>
              <Campo label="Tipo de comprobante">
                <Elegir
                  value={fact.tipo}
                  onChange={(e) =>
                    setFact({
                      ...fact,
                      tipo: e.target.value as ComprobanteInput["tipo"],
                    })
                  }
                >
                  {["A", "B", "C", "RECIBO", "SIN_COMPROBANTE"].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </Elegir>
              </Campo>
              {(() => {
                const p = d.proveedores.find((p) => p.id === fact.proveedorId),
                  esperado =
                    p?.condicionIva === "responsable_inscripto" ? "A" : "C";
                return p &&
                  ![esperado, "SIN_COMPROBANTE", "RECIBO"].includes(
                    fact.tipo,
                  ) ? (
                  <p className="text-sm text-amber-700">
                    Por la condición IVA del proveedor se esperaba Factura{" "}
                    {esperado}. Revisá el tipo; podés continuar si corresponde.
                  </p>
                ) : null;
              })()}
              <Campo label="Número">
                <Input
                  value={fact.numero}
                  disabled={fact.tipo === "SIN_COMPROBANTE"}
                  onChange={(e) => setFact({ ...fact, numero: e.target.value })}
                />
              </Campo>
              <Campo label="Emisión (IVA)">
                <Input
                  type="date"
                  value={fact.fechaEmision}
                  onChange={(e) =>
                    setFact({ ...fact, fechaEmision: e.target.value })
                  }
                />
              </Campo>
              <Campo label="Vencimiento">
                <Input
                  type="date"
                  value={fact.vencimiento}
                  onChange={(e) =>
                    setFact({ ...fact, vencimiento: e.target.value })
                  }
                />
              </Campo>
              <Campo label="Período devengado (resultado)">
                <Input
                  type="month"
                  value={fact.periodoDevengado}
                  onChange={(e) =>
                    setFact({ ...fact, periodoDevengado: e.target.value })
                  }
                />
              </Campo>
              <Campo label={fact.tipo === "A" ? "Neto" : "Total"}>
                <MoneyInput
                  value={fact.importe}
                  onChange={(n) => setFact({ ...fact, importe: n })}
                />
              </Campo>
              {fact.tipo === "A" && (
                <Campo label="IVA">
                  <Elegir
                    value={fact.alicuotaIva}
                    onChange={(e) =>
                      setFact({
                        ...fact,
                        alicuotaIva: Number(e.target.value) as 0 | 21 | 10.5,
                      })
                    }
                  >
                    <option value={21}>21 %</option>
                    <option value={10.5}>10,5 %</option>
                    <option value={0}>Exento</option>
                  </Elegir>
                </Campo>
              )}
              {fact.tipo !== "SIN_COMPROBANTE" && (
                <AdjuntoProveedor
                  onUploaded={(path) => setFact({ ...fact, pdfPath: path })}
                />
              )}
              <p className="text-sm">
                IVA crédito:{" "}
                {fmtMoney(
                  importesProveedor(fact.tipo, fact.importe, fact.alicuotaIva)
                    .iva,
                )}
                <br />
                Total a Proveedores:{" "}
                {fmtMoney(
                  importesProveedor(fact.tipo, fact.importe, fact.alicuotaIva)
                    .total,
                )}
              </p>
              {fact.tipo === "SIN_COMPROBANTE" && (
                <p className="text-sm text-amber-700">
                  Sin respaldo fiscal: queda fuera del libro IVA y exportación
                  fiscal.
                </p>
              )}
              <Button
                disabled={pending}
                onClick={() =>
                  run(() =>
                    reemplazo
                      ? actions.reemplazarSinComprobante(reemplazo, fact)
                      : actions.cargarComprobante(fact),
                  )
                }
              >
                Guardar comprobante
              </Button>
            </div>
          ) : modal === "apertura" ? (
            <div className="space-y-4">
              <Campo label="Fecha de apertura">
                <Input
                  type="date"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                />
              </Campo>
              <Campo label="Descripción">
                <Input
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                />
              </Campo>
              {manual.map((l, i) => (
                <div key={i} className="grid grid-cols-[1fr_130px_130px] gap-2">
                  <Elegir
                    value={l.cuentaId}
                    onChange={(e) =>
                      setManual(
                        manual.map((v, j) =>
                          i === j ? { ...v, cuentaId: e.target.value } : v,
                        ),
                      )
                    }
                  >
                    <option value="">Cuenta</option>
                    {d.plan.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.codigo} · {c.nombre}
                      </option>
                    ))}
                  </Elegir>
                  <MoneyInput
                    placeholder="Debe"
                    value={l.debe}
                    onChange={(n) =>
                      setManual(
                        manual.map((v, j) => (i === j ? { ...v, debe: n } : v)),
                      )
                    }
                  />
                  <MoneyInput
                    placeholder="Haber"
                    value={l.haber}
                    onChange={(n) =>
                      setManual(
                        manual.map((v, j) =>
                          i === j ? { ...v, haber: n } : v,
                        ),
                      )
                    }
                  />
                </div>
              ))}
              <Button
                variant="outline"
                onClick={() =>
                  setManual([...manual, { cuentaId: "", debe: 0, haber: 0 }])
                }
              >
                Agregar línea
              </Button>
              <p>
                Debe {fmtMoney(manual.reduce((a, l) => a + l.debe, 0))} · Haber{" "}
                {fmtMoney(manual.reduce((a, l) => a + l.haber, 0))}
              </p>
              <Button
                disabled={pending}
                onClick={() =>
                  run(() =>
                    actions.asientoManual({
                      fecha,
                      descripcion,
                      lineas: manual,
                    }),
                  )
                }
              >
                Registrar asiento
              </Button>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo label="Cuenta origen">
                <Elegir
                  value={cuenta}
                  onChange={(e) => setCuenta(e.target.value)}
                >
                  {d.cuentas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </Elegir>
              </Campo>
              <Campo
                label={
                  modal === "transferencia" ? "Cuenta destino" : "Contrapartida"
                }
              >
                <Elegir
                  value={modal === "transferencia" ? destino : contra}
                  onChange={(e) =>
                    modal === "transferencia"
                      ? setDestino(e.target.value)
                      : setContra(e.target.value)
                  }
                >
                  <option value="">Elegir…</option>
                  {(modal === "transferencia" ? d.cuentas : d.plan).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </Elegir>
              </Campo>
              <Campo label="Fecha">
                <Input
                  type="date"
                  value={fecha}
                  onChange={(e) => setFecha(e.target.value)}
                />
              </Campo>
              <Campo label="Importe">
                <MoneyInput value={importe} onChange={setImporte} />
              </Campo>
              <Campo label="Descripción">
                <Input
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                />
              </Campo>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={confirmar}
                  onChange={(e) => setConfirmar(e.target.checked)}
                />
                Confirmar si el saldo del sistema no alcanza
              </label>
              <Button
                disabled={pending}
                onClick={() =>
                  run(() =>
                    actions.registrarDinero(
                      {
                        tipo: modal as MovimientoDineroInput["tipo"],
                        fecha,
                        cuentaId: cuenta,
                        destinoId: destino || undefined,
                        cuentaContableId: contra || undefined,
                        importe,
                        descripcion,
                        confirmarSaldo: confirmar,
                      },
                      extractoSel || undefined,
                    ),
                  )
                }
              >
                Confirmar movimiento
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
