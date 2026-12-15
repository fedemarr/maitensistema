"use client";
import { etiquetaIva } from "@/lib/iva";

import { Fecha } from "@/components/gestion/fecha";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { FileText, FileMinus, FilePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tarjeta } from "@/components/gestion/primitives";
import { fmtMoney } from "@/lib/format";
import { hoy } from "@/features/tesoreria/schema";
import { reenviarFactura } from "@/features/afip/actions";
import { borrarBorrador } from "./actions";
import { FacturaModal } from "./form";
import type { DatosFacturacion } from "./queries";
import type { EmitirInput } from "./schema";
export function FacturacionPanel({
  data: d,
  editable,
}: {
  data: DatosFacturacion;
  editable: boolean;
}) {
  const params = useSearchParams();
  const router = useRouter(),
    [tab, setTab] = useState(params.get("tab") === "comprobantes" ? "comprobantes" : "emitir"),
    // Adenda v1.14: Inicio → "N facturas sin enviar" abre con este filtro.
    [sinEnviar, setSinEnviar] = useState(params.get("envio") === "pendiente"),
    [q, setQ] = useState(""),
    [filtros, setFiltros] = useState<Record<string, string>>({}),
    [desc, setDesc] = useState(true),
    [sort, setSort] = useState("Fecha"),
    [modal, setModal] = useState<"factura" | "nc" | "nd" | null>(null),
    [ref, setRef] = useState<string | null>(null),
    [borrador, setBorrador] = useState<EmitirInput | undefined>(),
    [pending, start] = useTransition();
  const numero = (f: DatosFacturacion["comprobantes"][number]) =>
    `${String(f.puntoVenta).padStart(5, "0")}-${String(f.numero).padStart(8, "0")}`;
  const cliente = (f: DatosFacturacion["comprobantes"][number]) =>
    d.clientes.find((c) => c.id === f.clienteId);
  const vals = (f: DatosFacturacion["comprobantes"][number]) => ({
    Fecha: f.fechaEmision ?? f.createdAt.toISOString().slice(0, 10),
    Cliente: cliente(f)?.razonSocial ?? "",
    Tipo: f.tipoComprobante,
    Número: numero(f),
    Neto: String(f.importeNeto),
    Total: String(f.importeTotal),
    Envío:
      f.origen === "externa"
        ? "—"
        : f.enviada
          ? "Enviada"
          : !cliente(f)?.mailFacturacion && !cliente(f)?.mailContacto
            ? "Sin mail"
            : "Error",
    Cobro: f.tipoComprobante.startsWith("NC") ? "—" : f.estadoCobro,
  });
  const madres = d.comprobantes
    .filter((f) => !f.comprobanteAsociadoId)
    .filter(
      (f) =>
        [
          numero(f),
          cliente(f)?.razonSocial,
          cliente(f)?.nombreFantasia,
          cliente(f)?.docNumero,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()) &&
        (!sinEnviar || ["Sin mail", "Error"].includes(vals(f).Envío)) &&
        Object.entries(vals(f)).every(([k, v]) =>
          v.toLowerCase().includes((filtros[k] ?? "").toLowerCase()),
        ),
    )
    .sort((a, b) => {
      const valor = (f: typeof a): string | number =>
        sort === "Neto"
          ? Number(f.importeNeto)
          : sort === "Total"
            ? Number(f.importeTotal)
            : ((vals(f) as Record<string, string>)[sort] ?? "");
      const av = valor(a),
        bv = valor(b);
      return (
        (typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv))) * (desc ? -1 : 1)
      );
    });

  const visibles = madres.flatMap((f) => [
    f,
    ...d.comprobantes
      .filter((n) => n.comprobanteAsociadoId === f.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
  ]);
  function abrir(t: "factura" | "nc" | "nd", id: string | null = null) {
    setBorrador(undefined);
    setRef(id);
    setModal(t);
  }
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">Facturación</h1>
        <p className="text-sm text-muted-foreground">
          Emití comprobantes y encontrá sus PDF, envíos y estado de cobro.
        </p>
      </header>
      <div className="flex gap-2 border-b pb-3">
        <Button
          variant={tab === "emitir" ? "default" : "ghost"}
          onClick={() => setTab("emitir")}
        >
          Emitir
        </Button>
        <Button
          variant={tab === "comprobantes" ? "default" : "ghost"}
          onClick={() => setTab("comprobantes")}
        >
          Comprobantes
        </Button>
      </div>
      {tab === "emitir" ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {[
            {
              t: "factura" as const,
              title: "Factura",
              icon: FileText,
              text: "Productos, servicios, fletes o una venta pendiente de facturar.",
              context: `${d.comprobantes.filter((f) => ["A", "B"].includes(f.tipoComprobante) && (f.fechaEmision ?? "").startsWith(hoy().slice(0, 7))).length} facturas este mes`,
            },
            {
              t: "nc" as const,
              title: "Nota de crédito",
              icon: FileMinus,
              text: "Devolución, error o bonificación. Total, por ítems o por importe.",
              context: `Última NC: ${d.comprobantes.find((f) => f.tipoComprobante.startsWith("NC"))?.numero ?? "—"}`,
            },
            {
              t: "nd" as const,
              title: "Nota de débito",
              icon: FilePlus,
              text: "Intereses, diferencia de precio o gastos trasladados al cliente.",
              context: `Última ND: ${d.comprobantes.find((f) => f.tipoComprobante.startsWith("ND"))?.numero ?? "—"}`,
            },
          ].map((c) => (
            <Tarjeta key={c.t} className="flex flex-col gap-4">
              <c.icon className="text-primary" />
              <h2 className="text-lg font-semibold">{c.title}</h2>
              <p className="grow text-sm text-muted-foreground">{c.text}</p>
              <p className="text-xs text-muted-foreground">{c.context}</p>
              {editable && (
                <Button onClick={() => abrir(c.t)}>
                  Nueva {c.title.toLowerCase()}
                </Button>
              )}
            </Tarjeta>
          ))}
        </div>
      ) : (
        <>
          <Input
            className="max-w-lg"
            placeholder="Buscar número, cliente, razón social o CUIT…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {sinEnviar && (
            <p className="text-sm">
              Mostrando solo las facturas sin enviar (sin mail o con error).{" "}
              <button className="underline" onClick={() => setSinEnviar(false)}>
                Ver todas
              </button>
            </p>
          )}
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50">
                <tr>
                  {[
                    "Fecha",
                    "Cliente",
                    "Tipo",
                    "Número",
                    "Neto",
                    "Total",
                    "Envío",
                    "Cobro",
                    "PDF",
                    "NC / ND",
                  ].map((k) => (
                    <th key={k} className="min-w-28 p-3">
                      <button
                        onClick={() => {
                          setSort(k);
                          setDesc(sort === k ? !desc : false);
                        }}
                      >
                        {k}
                        {sort === k ? (desc ? " ↓" : " ↑") : ""}
                      </button>
                      {[
                        "Fecha",
                        "Cliente",
                        "Tipo",
                        "Número",
                        "Envío",
                        "Cobro",
                      ].includes(k) && (
                        <Input
                          aria-label={`Filtrar ${k}`}
                          placeholder="Filtrar…"
                          value={filtros[k] ?? ""}
                          onChange={(e) =>
                            setFiltros({ ...filtros, [k]: e.target.value })
                          }
                        />
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibles.map((f) => {
                  const c = cliente(f),
                    v = vals(f),
                    nc = f.tipoComprobante.startsWith("NC"),
                    esNota = nc || f.tipoComprobante.startsWith("ND");
                  return (
                    <tr
                      key={f.id}
                      className={`border-t ${f.comprobanteAsociadoId ? "bg-muted/30" : ""}`}
                    >
                      <td className="p-3">{<Fecha value={v.Fecha}/>}</td>
                      <td className="p-3">
                        <span>
                          {f.comprobanteAsociadoId ? "↳ " : ""}
                          {c?.nombreFantasia || c?.razonSocial || "—"}
                        </span>
                        <small className="block text-muted-foreground">
                          {etiquetaIva(c?.condicionIva)}
                        </small>
                        {f.movimientoId && (
                          <Link
                            href={`/movimientos/${f.movimientoId}`}
                            className="text-xs underline"
                          >
                            Ver venta
                          </Link>
                        )}
                      </td>
                      <td
                        className={`p-3 ${nc ? "text-red-700" : esNota ? "text-amber-700" : ""}`}
                      >
                        {v.Tipo}
                        {f.comprobanteAsociadoId && (
                          <small className="block">
                            sobre{" "}
                            {numero(
                              d.comprobantes.find(
                                (n) => n.id === f.comprobanteAsociadoId,
                              )!,
                            )}
                          </small>
                        )}
                      </td>
                      <td className="p-3 font-mono text-xs">
                        {numero(f)}
                        <small className="block">
                          {f.origen === "externa"
                            ? "externa · emitida en ARCA"
                            : `CAE …${f.cae?.slice(-5) ?? ""}`}
                        </small>
                      </td>
                      <td className="p-3">
                        {fmtMoney(Number(f.importeNeto) * (nc ? -1 : 1))}
                      </td>
                      <td className="p-3 font-medium">
                        {fmtMoney(Number(f.importeTotal) * (nc ? -1 : 1))}
                      </td>
                      <td className="p-3">
                        {v.Envío === "Sin mail" ? (
                          <Link
                            className="underline"
                            href={`/clientes/${c?.id}/editar`}
                          >
                            Sin mail
                          </Link>
                        ) : (
                          v.Envío
                        )}
                        {editable && v.Envío === "Error" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            onClick={() =>
                              start(async () => {
                                const r = await reenviarFactura(f.id);
                                if (r.ok) toast.success("Enviado.");
                                else toast.error(r.error);
                                router.refresh();
                              })
                            }
                          >
                            Reintentar
                          </Button>
                        )}
                      </td>
                      <td className="p-3 capitalize">{v.Cobro}</td>
                      <td className="p-3">
                        <a
                          href={`/api/facturas/${f.id}/pdf`}
                          target="_blank"
                          className="underline"
                        >
                          Ver PDF
                        </a>
                        {editable && f.origen !== "externa" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              start(async () => {
                                const r = await reenviarFactura(f.id);
                                if (r.ok) toast.success("Enviado.");
                                else toast.error(r.error);
                                router.refresh();
                              })
                            }
                          >
                            Enviar por mail
                          </Button>
                        )}
                      </td>
                      <td className="p-3">
                        {editable && !esNota && f.cae && (
                          <div className="flex gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => abrir("nc", f.id)}
                            >
                              NC
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => abrir("nd", f.id)}
                            >
                              ND
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!visibles.length && (
                  <tr>
                    <td
                      colSpan={10}
                      className="p-8 text-center text-muted-foreground"
                    >
                      No hay comprobantes para estos filtros.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            {visibles.length} de {d.comprobantes.length} comprobantes
          </p>
        </>
      )}
      {d.borradores.length > 0 && (
        <Tarjeta>
          <h2 className="mb-3 font-semibold">
            Borradores y emisiones a recuperar
          </h2>
          {d.borradores.map((b) => {
            const f = JSON.parse(b.datos) as EmitirInput & {
              intento?: unknown;
            };
            return (
              <div
                className="flex items-center justify-between gap-3 border-t py-3 text-sm"
                key={b.id}
              >
                <span>
                  {f.fecha} · {f.tipo} ·{" "}
                  {d.clientes.find((c) => c.id === f.clienteId)?.razonSocial}{" "}
                  {f.intento
                    ? "· Emisión pendiente de recuperar"
                    : "· Borrador"}
                </span>
                {editable && (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setBorrador(f);
                        setModal(f.tipo);
                      }}
                    >
                      Abrir
                    </Button>
                    {!f.intento && (
                      <Button
                        variant="ghost"
                        onClick={() =>
                          start(async () => {
                            await borrarBorrador(b.id);
                            router.refresh();
                          })
                        }
                      >
                        Borrar
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </Tarjeta>
      )}
      <FacturaModal
        key={`${modal}-${ref}-${borrador?.solicitudId ?? ""}`}
        data={d}
        tipo={modal ?? "factura"}
        facturaRefId={ref}
        borrador={borrador}
        open={Boolean(modal)}
        onOpenChange={(o) => {
          if (!o) setModal(null);
        }}
      />
    </div>
  );
}
