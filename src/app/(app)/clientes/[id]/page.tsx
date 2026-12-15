import { DownloadIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fichaCliente } from "@/features/clientes/queries";
import { clienteIncompleto } from "@/features/seguimiento/queries";
import {
  CONDICION_IVA_LABEL,
  CONDICION_PAGO_LABEL,
  TIPO_LABEL,
  domicilioFiscal,
  fmtDoc,
  nombreCliente,
  type CondicionIva,
  type CondicionPago,
  type TipoCliente,
} from "@/features/clientes/schema";
import { MEDIO_PAGO_LABEL, TIPO_LABEL as MOV_TIPO_LABEL } from "@/features/movimientos/schema";
import { puedeEscribir, requireUser } from "@/lib/auth";
import { fmtDate, fmtDateHora, fmtMoney, fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

import { Auditoria, ClienteAcciones, Reenviar, SolapasDatos } from "./_acciones";
import { CcCliente } from "./_cc";

export default async function FichaClientePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const UUID = /^[0-9a-f-]{36}$/i;
  const [ficha, incompleto] = UUID.test(id)
    ? await Promise.all([fichaCliente(id), clienteIncompleto(id)])
    : [null, false];
  if (!ficha) notFound();

  const c = ficha.cliente;
  const { stats } = ficha;
  const editable = puedeEscribir(user.rol);
  const iva = c.condicionIva as CondicionIva;
  const pago = c.condicionPago as CondicionPago;
  const mailFactura = c.mailFacturacion || c.mailContacto;

  const auditoriaTexto =
    `Creado ${fmtDate(c.createdAt)}${ficha.creadoPor ? ` · ${ficha.creadoPor}` : ""}` +
    (c.updatedAt.getTime() - c.createdAt.getTime() > 1000
      ? ` · última modificación ${fmtDate(c.updatedAt)}${ficha.modificadoPor ? ` · ${ficha.modificadoPor}` : ""}`
      : "");

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/clientes" className="text-sm text-muted-foreground hover:underline">
            ← Clientes
          </Link>
          <h1 className="text-2xl font-semibold">{nombreCliente(c)}</h1>
          {c.nombreFantasia ? <p className="text-sm text-muted-foreground">{c.razonSocial}</p> : null}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant="secondary">{TIPO_LABEL[c.tipo as TipoCliente] ?? c.tipo}</Badge>
            <Badge
              variant="secondary"
              className={cn(iva === "responsable_inscripto" && "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300")}
            >
              {CONDICION_IVA_LABEL[iva]}
            </Badge>
            <Badge variant="secondary">
              {CONDICION_PAGO_LABEL[pago]}
              {c.plazoDias ? ` · ${c.plazoDias} días` : ""}
            </Badge>
            {c.activo ? <Badge variant="secondary">Activo</Badge> : <Badge variant="outline">Inactivo</Badge>}
            {incompleto ? (
              <Badge className="bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100">
                Datos incompletos
              </Badge>
            ) : null}
          </div>
          {incompleto ? (
            <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Vino del seguimiento comercial sin CUIT/DNI (o sin domicilio fiscal siendo RI). Las
              ventas se cargan, pero no se le puede facturar hasta completar los datos con Editar.
            </p>
          ) : null}
        </div>
        {editable ? (
          <div className="flex gap-2">
            <Button variant="outline" render={<Link href={`/clientes/${id}/editar`} />}>
              Editar
            </Button>
            <ClienteAcciones id={id} activo={c.activo} saldo={stats.saldoCc} />
          </div>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            k: "Unidades compradas",
            v: fmtNumber(stats.unidades),
            d: `${fmtNumber(stats.unidades12m)} en los últimos 12 meses · ${stats.movimientos} movimientos`,
          },
          {
            k: "Ingresos netos (sin IVA)",
            v: fmtMoney(stats.ingresos),
            d: `${fmtMoney(stats.ingresos12m)} en los últimos 12 meses`,
          },
          { k: "En consignación", v: fmtNumber(stats.enConsignacion), d: "Unidades pendientes" },
          {
            k: "Cuenta corriente (con IVA)",
            v: stats.saldoCc ? fmtMoney(stats.saldoCc) : "—",
            d:
              (stats.saldoCc > 0
                ? stats.vencidoCc > 0
                  ? `Nos debe · ${fmtMoney(stats.vencidoCc)} vencido`
                  : "Nos debe · al día"
                : "Sin saldo") + ` · último mov. ${stats.ultimoMov ? fmtDate(stats.ultimoMov) : "—"}`,
            rojo: stats.vencidoCc > 0,
          },
        ].map((t) => (
          <Card key={t.k} className="gap-1">
            <CardHeader className="pb-0">
              <CardTitle className="text-[11px] uppercase text-muted-foreground">{t.k}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className={cn("text-xl font-bold tabular-nums", t.rojo && "text-destructive")}>{t.v}</p>
              <p className="text-xs text-muted-foreground">{t.d}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <CardTitle className="text-base">Datos</CardTitle>
          <Auditoria texto={auditoriaTexto} cambios={ficha.auditoria} />
        </CardHeader>
        <CardContent>
          <SolapasDatos
            solapas={[
              {
                key: "id",
                label: "Identificación y fiscal",
                datos: [
                  { label: "Razón social", value: c.razonSocial },
                  { label: "Nombre de fantasía", value: c.nombreFantasia },
                  { label: "Tipo", value: TIPO_LABEL[c.tipo as TipoCliente] ?? c.tipo },
                  {
                    label: c.docTipo === "dni" ? "DNI" : c.docTipo === "cuit" ? "CUIT" : "Documento",
                    value: c.docNumero ? fmtDoc(c.docTipo, c.docNumero) : c.docTipo === "sin_doc" ? "Sin documento" : null,
                  },
                  {
                    label: "Condición frente al IVA",
                    value: `${CONDICION_IVA_LABEL[iva]} → Factura ${iva === "responsable_inscripto" ? "A" : "B"}`,
                  },
                  {
                    label: "Domicilio fiscal",
                    value: [domicilioFiscal(c), c.domCp ? `CP ${c.domCp}` : ""].filter(Boolean).join(" · ") || null,
                  },
                  ...(c.padronConsultadoEl
                    ? [{ label: "Padrón de ARCA", value: `Consultado el ${fmtDate(c.padronConsultadoEl)}` }]
                    : []),
                ],
              },
              {
                key: "con",
                label: "Contacto",
                datos: [
                  {
                    label: "Persona de contacto",
                    value: c.contactoNombre ? `${c.contactoNombre}${c.contactoRol ? ` · ${c.contactoRol}` : ""}` : null,
                  },
                  { label: "Teléfono / WhatsApp", value: c.telefono },
                  { label: "Mail de contacto", value: c.mailContacto },
                  {
                    label: "Mail de facturación",
                    value: c.mailFacturacion || (c.mailContacto ? "(usa el de contacto)" : null),
                  },
                  { label: "Dirección de entrega", value: c.direccionEntrega || "(la fiscal)" },
                ],
              },
              {
                key: "com",
                label: "Comercial",
                datos: [
                  {
                    label: "Condición de pago",
                    value: `${CONDICION_PAGO_LABEL[pago]}${c.plazoDias ? ` · ${c.plazoDias} días` : ""}`,
                  },
                  { label: "Canal / cómo nos conoció", value: c.canal },
                  { label: "Socia responsable", value: c.sociaResponsable },
                  { label: "Notas", value: c.notas },
                ],
              },
            ]}
          />
        </CardContent>
      </Card>

      <CcCliente
        clienteId={id}
        saldo={stats.saldoCc}
        vencido={stats.vencidoCc}
        condicionPago={c.condicionPago}
        plazoDias={c.plazoDias}
        historial={ficha.cc}
        editable={editable}
      />

      {ficha.consignaciones.length ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Mercadería en consignación</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Fecha</TableHead>
                    <TableHead>Producto</TableHead>
                    <TableHead>Lote</TableHead>
                    <TableHead className="text-right">Entreg.</TableHead>
                    <TableHead className="text-right">Vend.</TableHead>
                    <TableHead className="text-right">Pend.</TableHead>
                    <TableHead>Vence</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ficha.consignaciones.map((x) => (
                    <TableRow key={x.id}>
                      <TableCell>{fmtDate(x.fecha)}</TableCell>
                      <TableCell className="font-medium">{x.producto}</TableCell>
                      <TableCell className="font-mono text-xs">{x.lote}</TableCell>
                      <TableCell className="text-right tabular-nums">{x.entregadas}</TableCell>
                      <TableCell className="text-right tabular-nums">{x.vendidas || "—"}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{x.pendientes || "—"}</TableCell>
                      <TableCell className="text-muted-foreground">{fmtDate(x.vence)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Movimientos con este cliente</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Producto</TableHead>
                  <TableHead className="text-right">Unidades</TableHead>
                  <TableHead className="text-right">Ingreso neto</TableHead>
                  <TableHead>Medio de pago</TableHead>
                  <TableHead>Comprobante</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ficha.movimientos.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-6 text-center text-sm text-muted-foreground">
                      Sin movimientos.
                    </TableCell>
                  </TableRow>
                ) : (
                  ficha.movimientos.map((m, i) => {
                    const esVenta = m.tipo === "venta" || m.tipo === "venta_consignacion";
                    return (
                      <TableRow key={`${m.itemId}-${i}`} className={cn(m.estado === "anulado" && "opacity-50")}>
                        <TableCell>{fmtDate(m.fecha)}</TableCell>
                        <TableCell>
                          <Badge variant="secondary">
                            {MOV_TIPO_LABEL[m.tipo as keyof typeof MOV_TIPO_LABEL] ?? m.tipo}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-medium">{m.producto}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNumber(Math.abs(m.cantidad))}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {Number(m.ingresoNeto) ? fmtMoney(m.ingresoNeto) : "—"}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {m.medioPago ? (MEDIO_PAGO_LABEL[m.medioPago as keyof typeof MEDIO_PAGO_LABEL] ?? m.medioPago) : "—"}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {m.comprobante ? (
                            <span className="font-mono">{m.comprobante}</span>
                          ) : esVenta && m.estado === "vigente" && editable ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              render={<Link href={`/movimientos/${m.movimientoId}`} prefetch={false} />}
                            >
                              Facturar
                            </Button>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Comprobantes</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Número</TableHead>
                  <TableHead className="text-right">Total (con IVA)</TableHead>
                  <TableHead>Envío</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {ficha.comprobantes.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                      Sin comprobantes.
                    </TableCell>
                  </TableRow>
                ) : (
                  ficha.comprobantes.map((f) => {
                    const esNc = f.tipoComprobante.startsWith("NC");
                    const externa = f.origen === "externa";
                    return (
                      <TableRow key={f.id}>
                        <TableCell>{fmtDate(f.fecha)}</TableCell>
                        <TableCell className="text-xs">
                          {esNc ? `Nota de crédito ${f.tipoComprobante.slice(2)}` : `Factura ${f.tipoComprobante}`}
                          {externa ? <span className="text-muted-foreground"> · externa</span> : null}
                        </TableCell>
                        <TableCell className="font-mono text-xs">
                          {externa ? (
                            f.numeroFmt
                          ) : (
                            <a
                              href={`/api/facturas/${f.id}/pdf`}
                              className="inline-flex items-center gap-1 hover:underline"
                              title="Descargar PDF"
                            >
                              {f.numeroFmt}
                              <DownloadIcon className="size-3" />
                            </a>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {esNc ? "−" : ""}
                          {fmtMoney(f.importeTotal)}
                        </TableCell>
                        <TableCell className="text-xs">
                          {externa ? (
                            <span className="text-muted-foreground">—</span>
                          ) : f.enviada ? (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              Enviada{f.enviadoA ? ` · ${f.enviadoA}` : ""}
                              {f.enviadaEn ? (
                                <span className="text-muted-foreground"> · {fmtDateHora(f.enviadaEn)}</span>
                              ) : null}
                            </span>
                          ) : f.envioError?.includes("no tiene email") || !mailFactura ? (
                            <span className="text-destructive">
                              Sin mail ·{" "}
                              {editable ? (
                                <Link href={`/clientes/${id}/editar`} className="underline">
                                  cargar en el cliente
                                </Link>
                              ) : (
                                "falta cargarlo"
                              )}
                            </span>
                          ) : f.envioError ? (
                            <span className="text-destructive" title={f.envioError}>
                              Error de envío
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Sin enviar</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {externa ? null : <Reenviar facturaId={f.id} editable={editable} />}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            Estado de envío según la adenda v1.3 §9.2. &quot;Reenviar&quot; manda el PDF de nuevo
            {mailFactura ? ` a ${mailFactura}` : ""}.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
