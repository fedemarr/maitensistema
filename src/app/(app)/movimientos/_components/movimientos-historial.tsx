"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import {
  EncabezadoFiltro,
  FiltrosActivos,
  ordenar,
  pasaFiltros,
  type Columna,
  type Filtro,
  type Orden,
} from "@/components/filtros-columna";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ComprobanteCelda,
  type ComprobanteInfo,
} from "@/features/afip/_components/comprobante-celda";
import {
  ESTADO_FACTURACION_LABEL,
  numeroComprobante,
} from "@/features/afip/schema";
import type { MovimientoRow } from "@/features/movimientos/queries";
import {
  IVA,
  MEDIO_PAGO_LABEL,
  TIPO_LABEL,
  type MedioPago,
} from "@/features/movimientos/schema";
import { cn } from "@/lib/utils";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

const ENTRA = new Set(["produccion", "devolucion_consignacion"]);
const ESTADO_LABEL: Record<string, string> = {
  anulado: "Anulado",
  con_nc_total: "Con NC",
};

export type FiltroRapido = "todos" | "pendientes" | "facturadas" | "sin";

const comprobanteTxt = (r: MovimientoRow) =>
  r.facturaTipo && r.facturaPuntoVenta != null && r.facturaNumero != null
    ? numeroComprobante(r.facturaTipo, r.facturaPuntoVenta, r.facturaNumero)
    : "";
const conIva = (r: MovimientoRow) =>
  r.estadoFacturacion ? Number(r.ingresoNeto) * IVA : 0;
const estadoTxt = (r: MovimientoRow) =>
  r.estadoFacturacion
    ? ESTADO_FACTURACION_LABEL[r.estadoFacturacion]
    : "No aplica";

const COLS: Columna<MovimientoRow>[] = [
  { key: "fecha", label: "Fecha", type: "date", get: (r) => r.fecha },
  { key: "producto", label: "Producto", type: "list", get: (r) => r.producto },
  {
    key: "tipo",
    label: "Tipo",
    type: "list",
    get: (r) => TIPO_LABEL[r.tipo] ?? r.tipo,
  },
  {
    key: "cliente",
    label: "Cliente / destino",
    type: "text",
    get: (r) => r.cliente ?? "",
  },
  { key: "lotes", label: "Lote", type: "text", get: (r) => r.lotes },
  {
    key: "cantidad",
    label: "Unid.",
    type: "num",
    align: "right",
    get: (r) => r.cantidad,
  },
  {
    key: "ingreso",
    label: "Ingreso",
    type: "num",
    align: "right",
    get: (r) => Number(r.ingresoNeto),
  },
  { key: "conIva", label: "Con IVA", type: "num", align: "right", get: conIva },
  {
    key: "envio",
    label: "Envío",
    type: "list",
    get: (r) => (Number(r.envioCobradoBruto) > 0 ? "Con envío" : "Sin envío"),
  },
  {
    key: "costo",
    label: "Costo",
    type: "num",
    align: "right",
    get: (r) => Number(r.costo),
  },
  { key: "comprobante", label: "Comprobante", type: "list", get: estadoTxt },
];
const ORDEN_DEFAULT: Orden = { key: "fecha", dir: -1 };

function pasaRapido(r: MovimientoRow, q: FiltroRapido) {
  if (q === "pendientes")
    return r.estadoFacturacion === "pendiente" && r.estado === "vigente";
  if (q === "facturadas")
    return (
      r.estadoFacturacion === "sistema" || r.estadoFacturacion === "externa"
    );
  if (q === "sin") return r.estadoFacturacion === "sin_comprobante";
  return true;
}

export function MovimientosHistorial({
  rows,
  puedeEscribir,
  puntoVentaSistema,
  filtroInicial = "todos",
}: {
  rows: MovimientoRow[];
  puedeEscribir: boolean;
  puntoVentaSistema: number;
  filtroInicial?: FiltroRapido;
}) {
  const [rapido, setRapido] = useState<FiltroRapido>(filtroInicial);
  const [q, setQ] = useState("");
  const [filtros, setFiltros] = useState<Record<string, Filtro>>({});
  const [orden, setOrden] = useState<Orden>(ORDEN_DEFAULT);

  // Una venta con varios ítems es UN comprobante: se cuenta una vez.
  const pendientes = useMemo(
    () =>
      new Set(
        rows
          .filter((r) => pasaRapido(r, "pendientes"))
          .map((r) => r.movimientoId),
      ).size,
    [rows],
  );
  const detallePorMov = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of rows) {
      if (!m.has(r.movimientoId)) m.set(r.movimientoId, []);
      m.get(r.movimientoId)!.push(`${Math.abs(r.cantidad)} × ${r.producto}`);
    }
    return m;
  }, [rows]);

  const base = rows.filter((r) => pasaRapido(r, rapido));
  const texto = q.trim().toLowerCase();
  const visibles = ordenar(
    base
      .filter((r) => pasaFiltros(r, COLS, filtros))
      .filter(
        (r) =>
          !texto ||
          [
            r.cliente,
            r.producto,
            TIPO_LABEL[r.tipo],
            comprobanteTxt(r),
            r.lotes,
          ]
            .join(" ")
            .toLowerCase()
            .includes(texto),
      ),
    COLS,
    orden,
  );
  // Las filas de una misma venta van juntas: el comprobante se muestra en la primera.
  const primeraDeMov = new Set<string>();

  const SEG: { k: FiltroRapido; label: string }[] = [
    { k: "todos", label: "Todos" },
    {
      k: "pendientes",
      label: `Pendientes de facturar${pendientes ? ` (${pendientes})` : ""}`,
    },
    { k: "facturadas", label: "Facturadas" },
    { k: "sin", label: "Sin comprobante" },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex overflow-hidden rounded-lg border bg-background text-xs">
          {SEG.map((s) => (
            <button
              key={s.k}
              type="button"
              onClick={() => setRapido(s.k)}
              className={cn(
                "border-r px-3 py-1.5 last:border-r-0",
                rapido === s.k
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
        <Input
          className="w-72"
          placeholder="Buscar cliente, producto o N.º de comprobante…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="text-xs text-muted-foreground">
          {visibles.length} de {rows.length} filas
        </span>
      </div>

      <FiltrosActivos
        cols={COLS}
        filtros={filtros}
        orden={orden}
        ordenDefault={ORDEN_DEFAULT}
        onQuitar={(k) =>
          setFiltros((f) => {
            const n = { ...f };
            delete n[k];
            return n;
          })
        }
        onLimpiarTodo={() => {
          setFiltros({});
          setOrden(ORDEN_DEFAULT);
        }}
      />

      <p className="text-xs text-muted-foreground">
        Ingreso en neto (sin IVA); &ldquo;Con IVA&rdquo; es lo que paga el
        cliente. Presentación, Consignación, Tester y Ajuste no llevan
        comprobante (—). El ▾ de la columna Comprobante cambia el estado; todo
        cambio queda en la auditoría.
      </p>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              {COLS.map((col) => (
                <TableHead
                  key={col.key}
                  className={col.align === "right" ? "text-right" : undefined}
                >
                  <EncabezadoFiltro
                    col={col}
                    rows={base}
                    filtro={filtros[col.key]}
                    orden={orden}
                    onOrden={setOrden}
                    onFiltro={(f) =>
                      setFiltros((prev) => {
                        const n = { ...prev };
                        if (f) n[col.key] = f;
                        else delete n[col.key];
                        return n;
                      })
                    }
                  />
                </TableHead>
              ))}
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibles.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={COLS.length + 1}
                  className="py-8 text-center text-sm text-muted-foreground"
                >
                  Sin movimientos.
                </TableCell>
              </TableRow>
            ) : (
              visibles.map((r) => {
                const entra = ENTRA.has(r.tipo);
                const neutro =
                  r.tipo === "consignacion" ||
                  r.tipo === "devolucion_consignacion";
                const anulado = r.estado !== "vigente";
                const esVenta = Boolean(r.estadoFacturacion);
                const mostrarComprobante = !primeraDeMov.has(r.movimientoId);
                primeraDeMov.add(r.movimientoId);
                const info: ComprobanteInfo = {
                  movimientoId: r.movimientoId,
                  estado: r.estado,
                  estadoFacturacion: r.estadoFacturacion,
                  cliente: r.cliente,
                  clienteCondicionIva: r.clienteCondicionIva,
                  detalle: detallePorMov.get(r.movimientoId)?.join(", "),
                  facturacionPor: r.facturacionPor,
                  facturacionEn: r.facturacionEn,
                  factura: r.facturaId
                    ? {
                        id: r.facturaId,
                        tipo: r.facturaTipo ?? "",
                        puntoVenta: r.facturaPuntoVenta ?? 0,
                        numero: r.facturaNumero ?? 0,
                        origen: r.facturaOrigen ?? "sistema",
                        conPdf: r.facturaConPdf,
                        fechaEmision: null,
                        enviada: r.facturaEnviada,
                        enviadoA: r.facturaEnviadoA,
                        enviadaEn: r.facturaEnviadaEn,
                        envioError: r.facturaEnvioError,
                      }
                    : null,
                };
                return (
                  <TableRow
                    key={r.itemId}
                    className={anulado ? "opacity-60" : undefined}
                  >
                    <TableCell
                      className={cn("tabular-nums", anulado && "line-through")}
                    >
                      {fmtDate(r.fecha)}
                    </TableCell>
                    <TableCell
                      className={cn(
                        "max-w-48 whitespace-normal font-medium",
                        anulado && "line-through",
                      )}
                    >
                      {r.producto}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={esVenta ? "default" : "secondary"}>
                          {TIPO_LABEL[r.tipo] ?? r.tipo}
                        </Badge>
                        {anulado ? (
                          <Badge
                            variant="outline"
                            className="text-[10px] text-destructive"
                          >
                            {ESTADO_LABEL[r.estado] ?? r.estado}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {r.cliente ?? "—"}
                      {r.medioPago ? (
                        <span className="block text-[11px]">
                          {MEDIO_PAGO_LABEL[r.medioPago as MedioPago] ??
                            r.medioPago}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {r.lotes}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span
                        className={
                          neutro
                            ? "text-muted-foreground"
                            : entra
                              ? "text-[var(--color-chart-1)]"
                              : "text-destructive"
                        }
                      >
                        {entra ? "+" : r.cantidad < 0 ? "" : "−"}
                        {fmtNumber(Math.abs(r.cantidad))}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(r.ingresoNeto) ? fmtMoney(r.ingresoNeto) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {conIva(r) ? fmtMoney(conIva(r)) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {mostrarComprobante
                        ? Number(r.envioCobradoBruto) > 0
                          ? fmtMoney(r.envioCobradoBruto)
                          : "—"
                        : "·"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(r.costo) ? fmtMoney(r.costo) : "—"}
                    </TableCell>
                    <TableCell>
                      {mostrarComprobante ? (
                        <ComprobanteCelda
                          info={info}
                          puedeEscribir={puedeEscribir}
                          puntoVentaSistema={puntoVentaSistema}
                        />
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          misma venta
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/movimientos/${r.movimientoId}`}
                        prefetch={false}
                        className="text-xs text-muted-foreground hover:underline"
                      >
                        Ver
                      </Link>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
