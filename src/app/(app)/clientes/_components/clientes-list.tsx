"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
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
import type { ClienteListItem } from "@/features/clientes/queries";
import {
  CONDICION_IVA_LABEL,
  CONDICION_IVA_PILL,
  CONDICION_PAGO_LABEL,
  TIPO_LABEL,
  fmtDoc,
  type CondicionIva,
  type CondicionPago,
  type TipoCliente,
} from "@/features/clientes/schema";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

type C = ClienteListItem;

const ORDEN_DEFAULT: Orden = { key: "nombre", dir: 1 };

const COLS: Columna<C>[] = [
  { key: "nombre", label: "Cliente", type: "text", get: (c) => `${c.nombre} ${c.razonSocial} ${c.docNumero ?? ""}` },
  { key: "tipo", label: "Tipo", type: "list", get: (c) => c.tipo, etiqueta: (v) => TIPO_LABEL[v as TipoCliente] ?? v },
  {
    key: "iva",
    label: "Cond. IVA",
    type: "list",
    get: (c) => c.condicionIva,
    etiqueta: (v) => CONDICION_IVA_LABEL[v as CondicionIva] ?? v,
  },
  {
    key: "contacto",
    label: "Contacto",
    type: "text",
    get: (c) => [c.mailContacto, c.mailFacturacion, c.telefono, c.contactoNombre].filter(Boolean).join(" "),
  },
  {
    key: "pago",
    label: "Cond. de pago",
    type: "list",
    get: (c) => c.condicionPago,
    etiqueta: (v) => CONDICION_PAGO_LABEL[v as CondicionPago] ?? v,
  },
  { key: "ult", label: "Últ. compra", type: "date", get: (c) => c.ultimaCompra, align: "right" },
  { key: "u12", label: "Unid. 12 m", type: "num", get: (c) => c.unidades12m, align: "right" },
  { key: "i12", label: "Ingresos 12 m", type: "num", get: (c) => c.ingresos12m, align: "right" },
  { key: "cons", label: "En consig.", type: "num", get: (c) => c.enConsignacion, align: "right" },
  {
    key: "saldo",
    label: "Saldo cta. cte.",
    type: "num",
    get: (c) => c.saldoCc,
    align: "right",
    extra: { label: "Solo con vencido", test: (c) => c.vencidoCc > 0 },
  },
  { key: "estado", label: "Estado", type: "list", get: (c) => (c.activo ? "Activo" : "Inactivo") },
];

export function ClientesList({ clientes }: { clientes: C[] }) {
  const [q, setQ] = useState("");
  const [inactivos, setInactivos] = useState(false);
  // Adenda v1.14: Inicio → "N clientes con datos incompletos" abre con este filtro.
  const params = useSearchParams();
  const [soloIncompletos, setSoloIncompletos] = useState(params.get("incompletos") === "1");
  const [filtros, setFiltros] = useState<Record<string, Filtro>>({});
  const [orden, setOrden] = useState<Orden>(ORDEN_DEFAULT);

  const base = useMemo(() => clientes.filter((c) => inactivos || c.activo), [clientes, inactivos]);

  const filas = useMemo(() => {
    const t = q.trim().toLowerCase();
    const td = t.replace(/\D/g, "");
    const r = base.filter((c) => {
      if (soloIncompletos && !c.incompleto) return false;
      if (t) {
        const txt = [c.nombreFantasia, c.razonSocial, c.mailContacto, c.mailFacturacion, c.telefono, c.contactoNombre]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        const porDoc = td.length >= 3 && (c.docNumero ?? "").includes(td);
        if (!txt.includes(t) && !porDoc) return false;
      }
      return pasaFiltros(c, COLS, filtros);
    });
    return ordenar(r, COLS, orden);
  }, [base, q, filtros, orden, soloIncompletos]);

  const activos = clientes.filter((c) => c.activo).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          placeholder="Buscar por nombre, razón social, CUIT/DNI, mail, teléfono o contacto…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-md"
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={inactivos} onChange={(e) => setInactivos(e.target.checked)} />
          Mostrar inactivos
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={soloIncompletos} onChange={(e) => setSoloIncompletos(e.target.checked)} />
          Solo datos incompletos
        </label>
        <span className="ml-auto text-xs text-muted-foreground">
          {filas.length} de {inactivos ? clientes.length : activos} clientes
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

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              {COLS.map((col) => (
                <TableHead key={col.key} className={cn(col.align === "right" && "text-right")}>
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
            </TableRow>
          </TableHeader>
          <TableBody>
            {filas.length === 0 ? (
              <TableRow>
                <TableCell colSpan={COLS.length} className="py-8 text-center text-sm text-muted-foreground">
                  {clientes.length === 0
                    ? "Todavía no hay clientes."
                    : "Ningún cliente coincide con la búsqueda o los filtros."}
                </TableCell>
              </TableRow>
            ) : (
              filas.map((c) => (
                <TableRow key={c.id} className={cn(!c.activo && "opacity-60")}>
                  <TableCell className="max-w-64 whitespace-normal">
                    <Link href={`/clientes/${c.id}`} className="font-semibold hover:underline">
                      {c.nombre}
                    </Link>
                    {c.incompleto ? (
                      <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 dark:bg-amber-900 dark:text-amber-100">
                        Datos incompletos
                      </span>
                    ) : null}
                    {c.nombreFantasia ? (
                      <p className="text-xs text-muted-foreground">{c.razonSocial}</p>
                    ) : null}
                    {c.docNumero ? (
                      <p className="text-xs text-muted-foreground">
                        {c.docTipo === "cuit" ? "CUIT" : "DNI"} {fmtDoc(c.docTipo, c.docNumero)}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-xs">{TIPO_LABEL[c.tipo as TipoCliente] ?? c.tipo}</TableCell>
                  <TableCell>
                    <Badge
                      variant="secondary"
                      className={cn(
                        c.condicionIva === "responsable_inscripto" &&
                          "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
                      )}
                    >
                      {CONDICION_IVA_PILL[c.condicionIva as CondicionIva] ?? c.condicionIva}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">
                    {c.mailFacturacion || c.mailContacto ? (
                      <p className="max-w-48 truncate">{c.mailFacturacion || c.mailContacto}</p>
                    ) : (
                      <p className="text-muted-foreground">sin mail</p>
                    )}
                    <p className="text-muted-foreground">{c.telefono || "—"}</p>
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap">
                    {CONDICION_PAGO_LABEL[c.condicionPago as CondicionPago] ?? c.condicionPago}
                    {c.plazoDias ? <span className="text-muted-foreground"> · {c.plazoDias} d</span> : null}
                  </TableCell>
                  <TableCell className="text-right text-xs whitespace-nowrap">
                    {c.ultimaCompra ? fmtDate(c.ultimaCompra) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.unidades12m ? fmtNumber(c.unidades12m) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.ingresos12m ? fmtMoney(c.ingresos12m) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.enConsignacion ? fmtNumber(c.enConsignacion) : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">
                    {c.saldoCc ? (
                      <span className={cn(c.vencidoCc > 0 && "font-medium text-destructive")}>
                        {fmtMoney(c.saldoCc)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                    {c.vencidoCc > 0 ? (
                      <p className="text-[11px] text-destructive">vencido {fmtMoney(c.vencidoCc)}</p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {c.activo ? (
                      <Badge variant="secondary">Activo</Badge>
                    ) : (
                      <Badge variant="outline">Inactivo</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        Saldo en rojo = tiene cuotas vencidas según su condición de pago. &quot;Últ. compra&quot; es la
        última Venta o Venta desde consignación. &quot;12 m&quot; son los últimos 12 meses; el
        acumulado histórico está en la ficha.
      </p>
    </div>
  );
}
