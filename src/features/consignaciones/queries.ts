import "server-only";

import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  clientes,
  configuracionConsignacion,
  consignaciones,
  facturas,
  lotes,
  movimientoItems,
  movimientos,
  perfiles,
  preciosVenta,
  productos,
  remitos,
  rendicionesConsignacion,
} from "@/db/schema";
import { domicilioFiscal, nombreCliente } from "@/features/clientes/schema";
import { TIPOS_CLIENTE_MAYORISTA } from "@/features/precios/schema";
import { configStock } from "@/features/stock/queries";
import { estadoLote, hoyStock } from "@/features/stock/schema";

import { numeroRemito, type LineaRemito } from "./lib/remito";
import {
  estadoCliente,
  type ClienteConsignacion,
  type EventoHistorial,
  type LineaConsignacion,
} from "./schema";

export async function configConsignacion() {
  const [c] = await db.select().from(configuracionConsignacion).limit(1);
  return (
    c ?? {
      id: 1,
      plazoDias: 30,
      avisoDias: 7,
      remitoTipo: "X",
      remitoLeyenda:
        "Mercadería entregada en consignación. No constituye venta. Sujeta a rendición antes del {fecha}.",
    }
  );
}

/**
 * Pantalla "Por cliente" (adenda v1.12 §2): una fila por cliente con mercadería
 * afuera; el detalle por línea y lote va debajo. Orden: plazo más próximo primero.
 */
export async function consignacionesPorCliente(): Promise<{
  clientes: ClienteConsignacion[];
  config: Awaited<ReturnType<typeof configConsignacion>>;
  umbrales: { amarillo: number; rojo: number };
}> {
  const hoy = hoyStock();
  const seisMeses = new Date(Date.parse(`${hoy}T12:00:00Z`) - 183 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const [config, cfgStock, filas, historico, listas] = await Promise.all([
    configConsignacion(),
    configStock(),
    db
      .select({
        id: consignaciones.id,
        clienteId: consignaciones.clienteId,
        razonSocial: clientes.razonSocial,
        nombreFantasia: clientes.nombreFantasia,
        tipoCliente: clientes.tipo,
        condicionIva: clientes.condicionIva,
        condicionPago: clientes.condicionPago,
        plazoDias: clientes.plazoDias,
        mail: sql<string | null>`coalesce(${clientes.mailFacturacion}, ${clientes.mailContacto})`,
        productoId: consignaciones.productoId,
        producto: productos.nombre,
        ppp: productos.ppp,
        loteId: consignaciones.loteId,
        lote: lotes.nombre,
        venceLote: lotes.fechaVencimiento,
        fecha: consignaciones.fecha,
        remitoId: consignaciones.remitoId,
        remitoPv: remitos.puntoVenta,
        remitoNumero: remitos.numero,
        entregadas: consignaciones.entregadas,
        vendidas: consignaciones.vendidas,
        devueltas: consignaciones.devueltas,
        rendirAntesDe: consignaciones.rendirAntesDe,
      })
      .from(consignaciones)
      .innerJoin(clientes, eq(clientes.id, consignaciones.clienteId))
      .innerJoin(productos, eq(productos.id, consignaciones.productoId))
      .innerJoin(lotes, eq(lotes.id, consignaciones.loteId))
      .leftJoin(remitos, eq(remitos.id, consignaciones.remitoId))
      .where(
        sql`${consignaciones.entregadas} - ${consignaciones.vendidas} - ${consignaciones.devueltas} > 0`,
      ),
    // % vendido de los últimos 6 meses (D-91).
    db
      .select({
        clienteId: consignaciones.clienteId,
        entregadas: sql<number>`sum(${consignaciones.entregadas})::int`,
        vendidas: sql<number>`sum(${consignaciones.vendidas})::int`,
      })
      .from(consignaciones)
      .where(gte(consignaciones.fecha, seisMeses))
      .groupBy(consignaciones.clienteId),
    db
      .select({
        productoId: preciosVenta.productoId,
        tipoLista: preciosVenta.tipoLista,
        precioNeto: preciosVenta.precioNeto,
      })
      .from(preciosVenta)
      .where(isNull(preciosVenta.vigenteHasta)),
  ]);

  const precio = (productoId: string, tipoCliente: string | null) => {
    const may = (TIPOS_CLIENTE_MAYORISTA as readonly string[]).includes(
      tipoCliente ?? "",
    );
    const de = (t: string) =>
      listas.find((l) => l.productoId === productoId && l.tipoLista === t);
    const p = (may ? (de("mayorista") ?? de("retail")) : de("retail"))?.precioNeto;
    return p != null ? Number(p) : null;
  };

  const porCliente = new Map<string, ClienteConsignacion>();
  for (const f of filas) {
    const pendientes = f.entregadas - f.vendidas - f.devueltas;
    const linea: LineaConsignacion = {
      id: f.id,
      productoId: f.productoId,
      producto: f.producto,
      loteId: f.loteId,
      lote: f.lote,
      venceLote: f.venceLote,
      estadoLote: estadoLote(
        f.venceLote,
        cfgStock.umbralAmarilloDias,
        cfgStock.umbralRojoDias,
        hoy,
      ),
      fecha: f.fecha,
      remitoId: f.remitoId,
      remito:
        f.remitoPv != null && f.remitoNumero != null
          ? numeroRemito(f.remitoPv, f.remitoNumero)
          : null,
      entregadas: f.entregadas,
      vendidas: f.vendidas,
      devueltas: f.devueltas,
      pendientes,
      rendirAntesDe: f.rendirAntesDe,
      ppp: Number(f.ppp),
      precioLista: precio(f.productoId, f.tipoCliente),
    };
    let c = porCliente.get(f.clienteId);
    if (!c) {
      const h = historico.find((x) => x.clienteId === f.clienteId);
      c = {
        clienteId: f.clienteId,
        cliente: nombreCliente(f),
        condicionIva: f.condicionIva,
        condicionPago: f.condicionPago,
        plazoDias: f.plazoDias,
        mail: f.mail,
        productos: 0,
        unidades: 0,
        valorCosto: 0,
        pctVendido:
          h && h.entregadas > 0
            ? Math.round((h.vendidas / h.entregadas) * 100)
            : null,
        ultimaEntrega: f.fecha,
        plazoMasProximo: f.rendirAntesDe,
        estado: "al_dia",
        lotesPorVencer: 0,
        lineas: [],
      };
      porCliente.set(f.clienteId, c);
    }
    c.lineas.push(linea);
    c.unidades += pendientes;
    c.valorCosto += pendientes * linea.ppp;
    if (f.fecha > c.ultimaEntrega) c.ultimaEntrega = f.fecha;
    if (f.rendirAntesDe < c.plazoMasProximo) c.plazoMasProximo = f.rendirAntesDe;
    if (["proximo", "urgente", "vencido"].includes(linea.estadoLote))
      c.lotesPorVencer += pendientes;
  }
  const lista = [...porCliente.values()].map((c) => ({
    ...c,
    productos: new Set(c.lineas.map((l) => l.productoId)).size,
    valorCosto: Math.round(c.valorCosto * 100) / 100,
    estado: estadoCliente(c.plazoMasProximo, hoy, config.avisoDias),
    lineas: c.lineas.sort((a, b) =>
      a.rendirAntesDe.localeCompare(b.rendirAntesDe),
    ),
  }));
  lista.sort((a, b) => a.plazoMasProximo.localeCompare(b.plazoMasProximo));
  return {
    clientes: lista,
    config,
    umbrales: {
      amarillo: cfgStock.umbralAmarilloDias,
      rojo: cfgStock.umbralRojoDias,
    },
  };
}

/** Avisos de Inicio (§2): plazo vencido / por vencer y lotes por vencer en clientes. */
export async function alertasConsignacion() {
  const { clientes: cs, config } = await consignacionesPorCliente();
  return {
    vencidos: cs
      .filter((c) => c.estado === "para_rendir")
      .map((c) => ({ cliente: c.cliente, desde: c.plazoMasProximo })),
    pronto: cs.filter((c) => c.estado === "rendir_pronto").length,
    lotes: cs.flatMap((c) =>
      c.lineas
        .filter((l) => ["proximo", "urgente", "vencido"].includes(l.estadoLote))
        .map((l) => ({
          cliente: c.cliente,
          producto: l.producto,
          lote: l.lote,
          vence: l.venceLote,
          estado: l.estadoLote,
          unidades: l.pendientes,
        })),
    ),
    avisoDias: config.avisoDias,
  };
}

/** Pendiente por producto/lote de un cliente (formularios acotados, D-92). */
export async function pendientesDeCliente(clienteId: string) {
  const rows = await db
    .select({
      consignacionId: consignaciones.id,
      productoId: consignaciones.productoId,
      loteId: consignaciones.loteId,
      lote: lotes.nombre,
      vence: lotes.fechaVencimiento,
      pendientes: sql<number>`(${consignaciones.entregadas} - ${consignaciones.vendidas} - ${consignaciones.devueltas})::int`,
    })
    .from(consignaciones)
    .innerJoin(lotes, eq(lotes.id, consignaciones.loteId))
    .where(
      and(
        eq(consignaciones.clienteId, clienteId),
        sql`${consignaciones.entregadas} - ${consignaciones.vendidas} - ${consignaciones.devueltas} > 0`,
      ),
    );
  return rows;
}

/** Historial (§8): entregas (movimientos Consignación) y rendiciones. */
export async function historialConsignaciones(): Promise<EventoHistorial[]> {
  const [entregas, rends] = await Promise.all([
    db
      .select({
        movId: movimientos.id,
        fecha: movimientos.fecha,
        creado: movimientos.createdAt,
        clienteId: movimientos.clienteId,
        razonSocial: clientes.razonSocial,
        nombreFantasia: clientes.nombreFantasia,
        quien: perfiles.nombre,
        remitoId: remitos.id,
        remitoPv: remitos.puntoVenta,
        remitoNumero: remitos.numero,
        remitoTipo: remitos.tipo,
        rendirAntesDe: remitos.rendirAntesDe,
        lineas: remitos.lineas,
        items: sql<string>`(select string_agg(mi.cantidad || ' × ' || p.nombre, ' · ') from ${movimientoItems} mi join ${productos} p on p.id = mi.producto_id where mi.movimiento_id = ${movimientos.id})`,
        unidades: sql<number>`(select coalesce(sum(mi.cantidad), 0)::int from ${movimientoItems} mi where mi.movimiento_id = ${movimientos.id})`,
      })
      .from(movimientos)
      .innerJoin(clientes, eq(clientes.id, movimientos.clienteId))
      .leftJoin(perfiles, eq(perfiles.id, movimientos.creadoPor))
      .leftJoin(remitos, eq(remitos.movimientoId, movimientos.id))
      .where(
        and(eq(movimientos.tipo, "consignacion"), eq(movimientos.estado, "vigente")),
      )
      .orderBy(desc(movimientos.fecha))
      .limit(300),
    db
      .select({
        r: rendicionesConsignacion,
        razonSocial: clientes.razonSocial,
        nombreFantasia: clientes.nombreFantasia,
        quien: perfiles.nombre,
        ventaEstado: movimientos.estadoFacturacion,
      })
      .from(rendicionesConsignacion)
      .innerJoin(clientes, eq(clientes.id, rendicionesConsignacion.clienteId))
      .leftJoin(perfiles, eq(perfiles.id, rendicionesConsignacion.usuarioId))
      .leftJoin(
        movimientos,
        eq(movimientos.id, rendicionesConsignacion.ventaMovimientoId),
      )
      .orderBy(desc(rendicionesConsignacion.fecha))
      .limit(300),
  ]);

  const ventaIds = rends
    .map((x) => x.r.ventaMovimientoId)
    .filter((x): x is string => !!x);
  const facts = ventaIds.length
    ? await db
        .select({
          movimientoId: facturas.movimientoId,
          tipo: facturas.tipoComprobante,
          pv: facturas.puntoVenta,
          numero: facturas.numero,
        })
        .from(facturas)
        .where(
          and(
            inArray(facturas.movimientoId, ventaIds),
            inArray(facturas.tipoComprobante, ["A", "B", "C"]),
          ),
        )
    : [];

  const eventos: EventoHistorial[] = [];
  for (const e of entregas) {
    const lineas: LineaRemito[] = e.lineas ? JSON.parse(e.lineas) : [];
    const detalle = lineas.length
      ? lineas.map((l) => `${l.cantidad} × ${l.producto} (${l.lote})`).join(" · ")
      : (e.items ?? "");
    eventos.push({
      id: e.movId,
      fecha: e.fecha,
      tipo: "Entrega",
      clienteId: e.clienteId!,
      cliente: nombreCliente(e),
      detalle:
        detalle +
        (e.rendirAntesDe ? ` · rendir antes del ${fmt(e.rendirAntesDe)}` : ""),
      unidades: e.unidades,
      importe: null,
      documentos: [
        ...(e.remitoId && e.remitoPv != null && e.remitoNumero != null
          ? [
              {
                label: `Remito ${e.remitoTipo} ${numeroRemito(e.remitoPv, e.remitoNumero)}`,
                href: `/api/consignaciones/remitos/${e.remitoId}/pdf`,
              },
            ]
          : []),
        { label: "Movimiento", href: `/movimientos/${e.movId}` },
      ],
      quien: e.quien,
      creado: e.creado.toISOString(),
    });
  }
  for (const x of rends) {
    const r = x.r;
    const lineas: {
      producto: string;
      lote: string;
      vendido: number;
      devuelto: number;
      apto: boolean;
      queda: number;
    }[] = JSON.parse(r.lineas);
    const f = facts.find((f) => f.movimientoId === r.ventaMovimientoId);
    const docs: EventoHistorial["documentos"] = [];
    if (r.ventaMovimientoId)
      docs.push({
        label: `Venta · ${
          f
            ? `Factura ${f.tipo} ${String(f.pv).padStart(5, "0")}-${String(f.numero).padStart(8, "0")}`
            : x.ventaEstado === "sin_comprobante"
              ? "sin comprobante"
              : x.ventaEstado === "pendiente"
                ? "pendiente de facturar"
                : (x.ventaEstado ?? "")
        }`,
        href: `/movimientos/${r.ventaMovimientoId}`,
      });
    if (r.reciboId) docs.push({ label: "Recibo a cuenta (Caja)", href: "/tesoreria" });
    if (r.devolucionMovimientoId)
      docs.push({
        label: r.noAptas ? `Devolución + baja de ${r.noAptas} no aptas` : "Devolución",
        href: `/movimientos/${r.devolucionMovimientoId}`,
      });
    if (!docs.length) docs.push({ label: "Visita sin cambios · plazo renovado" });
    eventos.push({
      id: r.id,
      fecha: r.fecha,
      tipo: "Rendición",
      clienteId: r.clienteId,
      cliente: nombreCliente(x),
      detalle: lineas
        .map(
          (l) =>
            `${l.producto} · ${l.lote}: vendido ${l.vendido} · devuelto ${l.devuelto}${l.devuelto && !l.apto ? " (no apto)" : ""} · queda ${l.queda}`,
        )
        .join(" · "),
      unidades: r.unidadesVendidas,
      importe: Number(r.importeTotal) || null,
      documentos: docs,
      quien: x.quien,
      creado: r.createdAt.toISOString(),
    });
  }
  return eventos.sort(
    (a, b) => b.fecha.localeCompare(a.fecha) || b.creado.localeCompare(a.creado),
  );
}

function fmt(iso: string) {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** Datos del remito para el PDF y el mail (§7). */
export async function remitoCompleto(id: string) {
  const [r] = await db
    .select({
      r: remitos,
      razonSocial: clientes.razonSocial,
      nombreFantasia: clientes.nombreFantasia,
      condicionIva: clientes.condicionIva,
      docTipo: clientes.docTipo,
      docNumero: clientes.docNumero,
      domCalle: clientes.domCalle,
      domLocalidad: clientes.domLocalidad,
      domProvincia: clientes.domProvincia,
      domCp: clientes.domCp,
      mail: sql<string | null>`coalesce(${clientes.mailFacturacion}, ${clientes.mailContacto})`,
    })
    .from(remitos)
    .innerJoin(clientes, eq(clientes.id, remitos.clienteId))
    .where(eq(remitos.id, id))
    .limit(1);
  if (!r) return null;
  const cfg = await configConsignacion();
  return {
    ...r.r,
    numeroTexto: numeroRemito(r.r.puntoVenta, r.r.numero),
    cliente: nombreCliente(r),
    razonSocial: r.razonSocial,
    condicionIva: r.condicionIva,
    doc: r.docNumero ? `${r.docTipo ?? ""} ${r.docNumero}`.trim() : null,
    domicilio: domicilioFiscal(r) || null,
    mail: r.mail,
    lineasRemito: JSON.parse(r.r.lineas) as LineaRemito[],
    leyenda: cfg.remitoLeyenda.replace("{fecha}", fmt(r.r.rendirAntesDe)),
  };
}
export type RemitoCompleto = NonNullable<Awaited<ReturnType<typeof remitoCompleto>>>;

/** Pendiente por cliente y producto (formulario de Movimientos acotado, D-92). */
export async function consignadoPorClienteProducto() {
  return db
    .select({
      clienteId: consignaciones.clienteId,
      productoId: consignaciones.productoId,
      pendientes: sql<number>`sum(${consignaciones.entregadas} - ${consignaciones.vendidas} - ${consignaciones.devueltas})::int`,
    })
    .from(consignaciones)
    .where(
      sql`${consignaciones.entregadas} - ${consignaciones.vendidas} - ${consignaciones.devueltas} > 0`,
    )
    .groupBy(consignaciones.clienteId, consignaciones.productoId);
}
