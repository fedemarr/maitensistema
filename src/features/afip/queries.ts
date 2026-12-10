import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  clientes,
  facturas,
  movimientoItems,
  movimientos,
  productos,
} from "@/db/schema";
import { domicilioFiscal, type CondicionIva } from "@/features/clientes/schema";
import { round2 } from "@/lib/stock";
import {
  condicionVenta,
  importesComprobante,
  type ItemPrecio,
  type PrecioAncla,
} from "./importes";
import { TIPOS_ORIGINALES, tipoFacturaEsperado } from "./schema";

/** Mail al que va la factura: el de facturación o, si no hay, el de contacto (§2.3). */
function mailFactura(c: {
  mailFacturacion: string | null;
  mailContacto: string | null;
}) {
  return c.mailFacturacion?.trim() || c.mailContacto?.trim() || null;
}

export type MovimientoParaFacturar = {
  movimientoId: string;
  fecha: string;
  tipo: string;
  clienteId: string | null;
  clienteNombre: string | null;
  clienteCuit: string | null;
  clienteEmail: string | null;
  clienteDomicilio: string | null;
  clienteCondicionIva: CondicionIva | null;
  medioPago: string | null;
  importeNeto: number;
  importeIva: number;
  importeTotal: number;
  items: ({ productoId: string; producto: string } & ItemPrecio)[];
};

const itemPrecio = (it: {
  cantidad: number;
  precioNeto: string | null;
  precioBruto: string | null;
  precioAncla: string;
}): ItemPrecio => ({
  cantidad: it.cantidad,
  precioNeto: Number(it.precioNeto ?? 0),
  precioBruto:
    Number(it.precioBruto ?? 0) ||
    Math.round(Number(it.precioNeto ?? 0) * 121) / 100,
  ancla: (it.precioAncla as PrecioAncla) ?? "neto",
});

/** Datos de un movimiento de venta para facturar (o null si no es venta). */
export async function movimientoParaFacturar(
  movimientoId: string,
): Promise<MovimientoParaFacturar | null> {
  const mov = await db.query.movimientos.findFirst({
    where: eq(movimientos.id, movimientoId),
  });
  if (!mov || (mov.tipo !== "venta" && mov.tipo !== "venta_consignacion"))
    return null;

  const cliente = mov.clienteId
    ? await db.query.clientes.findFirst({
        where: eq(clientes.id, mov.clienteId),
      })
    : null;

  const items = await db
    .select({
      productoId: movimientoItems.productoId,
      producto: productos.nombre,
      cantidad: movimientoItems.cantidad,
      precioNeto: movimientoItems.precioNeto,
      precioBruto: movimientoItems.precioBruto,
      precioAncla: movimientoItems.precioAncla,
    })
    .from(movimientoItems)
    .innerJoin(productos, eq(movimientoItems.productoId, productos.id))
    .where(eq(movimientoItems.movimientoId, movimientoId));

  // Adenda v1.7 §3: B/C → total = Σ renglones con IVA y neto/IVA derivados; A → neto + 21 %.
  const tipo = tipoFacturaEsperado(cliente?.condicionIva);
  const imp = importesComprobante(tipo, items.map(itemPrecio));
  const importeNeto = imp.neto;
  const importeIva = imp.iva;
  const importeTotal = imp.total;

  return {
    movimientoId,
    fecha: mov.fecha,
    tipo: mov.tipo,
    clienteId: mov.clienteId,
    // En la factura va la razón social (D-26), no el nombre de fantasía.
    clienteNombre: cliente?.razonSocial ?? null,
    clienteCuit:
      cliente && cliente.docTipo !== "sin_doc" ? cliente.docNumero : null,
    clienteEmail: cliente ? mailFactura(cliente) : null,
    clienteDomicilio: cliente ? domicilioFiscal(cliente) || null : null,
    clienteCondicionIva: (cliente?.condicionIva as CondicionIva) ?? null,
    medioPago: mov.medioPago,
    importeNeto,
    importeIva,
    importeTotal,
    items: items.map((it) => ({
      productoId: it.productoId,
      producto: it.producto,
      ...itemPrecio(it),
    })),
  };
}

export type FacturaRow = {
  id: string;
  puntoVenta: number;
  tipoComprobante: string;
  numero: number;
  cae: string | null;
  caeVencimiento: string | null;
  importeTotal: string;
  createdAt: Date;
};

/** La factura ORIGINAL (A o B, no una NC) de un movimiento, si tiene. */
export async function facturaDeMovimiento(
  movimientoId: string,
): Promise<FacturaRow | null> {
  const row = await db.query.facturas.findFirst({
    where: and(
      eq(facturas.movimientoId, movimientoId),
      inArray(facturas.tipoComprobante, [...TIPOS_ORIGINALES]),
    ),
  });
  return row ?? null;
}

/** Todas las notas de crédito ya emitidas contra una factura. */
export async function notasCreditoDeFactura(facturaId: string) {
  return db.query.facturas.findMany({
    where: and(
      eq(facturas.comprobanteAsociadoId, facturaId),
      sql`${facturas.tipoComprobante} like 'NC%'`,
    ),
    orderBy: (f, { asc }) => [asc(f.createdAt)],
  });
}

/** Importe que todavía se puede notar (total − NC ya emitidas). */
export async function saldoFactura(facturaId: string): Promise<number> {
  const factura = await db.query.facturas.findFirst({
    where: eq(facturas.id, facturaId),
  });
  if (!factura) return 0;
  const ncs = await notasCreditoDeFactura(facturaId);
  const notado = ncs.reduce((a, nc) => a + Number(nc.importeTotal), 0);
  return round2(Number(factura.importeTotal) - notado);
}

export type FacturaCompleta = {
  id: string;
  origen: string;
  pdfPath: string | null;
  movimientoId: string | null;
  puntoVenta: number;
  tipoComprobante: string;
  codigoComprobante: number;
  numero: number;
  cae: string | null;
  caeVencimiento: string | null;
  docTipo: number;
  docNro: string;
  importeNeto: number;
  importeIva: number;
  importeTotal: number;
  fecha: string;
  clienteNombre: string | null;
  clienteEmail: string | null;
  clienteDomicilio: string | null;
  clienteCondicionIva: CondicionIva | null;
  motivo: string | null;
  /** Si es una NC, el comprobante que corrige. */
  asociado: {
    tipoComprobante: string;
    puntoVenta: number;
    numero: number;
  } | null;
  items: ({ producto: string; sku: string } & ItemPrecio)[];
  /** Condición de venta (RG 1415). */
  condicionVenta: string | null;
};

/** Todo lo necesario para armar el PDF de un comprobante (factura o NC) ya emitido. */
export async function facturaCompleta(
  facturaId: string,
): Promise<FacturaCompleta | null> {
  const f = await db.query.facturas.findFirst({
    where: eq(facturas.id, facturaId),
  });
  if (!f) return null;

  const mov = f.movimientoId
    ? await db.query.movimientos.findFirst({
        where: eq(movimientos.id, f.movimientoId),
      })
    : null;
  const cid = f.clienteId ?? mov?.clienteId;
  const cliente = cid
    ? await db.query.clientes.findFirst({ where: eq(clientes.id, cid) })
    : null;

  const asociado = f.comprobanteAsociadoId
    ? await db.query.facturas.findFirst({
        where: eq(facturas.id, f.comprobanteAsociadoId),
        columns: { tipoComprobante: true, puntoVenta: true, numero: true },
      })
    : null;

  // Para una NC parcial, los ítems mostrados son del movimiento original
  // (referencia); el importe de la NC puede no coincidir con la suma.
  const items = await db
    .select({
      productoId: productos.id,
      producto: productos.nombre,
      sku: productos.sku,
      cantidad: movimientoItems.cantidad,
      precioNeto: movimientoItems.precioNeto,
      precioBruto: movimientoItems.precioBruto,
      precioAncla: movimientoItems.precioAncla,
    })
    .from(movimientoItems)
    .innerJoin(productos, eq(movimientoItems.productoId, productos.id))
    .where(
      eq(
        movimientoItems.movimientoId,
        f.movimientoId ?? "00000000-0000-0000-0000-000000000000",
      ),
    );

  const snapshotJson = f.clienteSnapshot ?? mov?.clienteSnapshot;
  const snapshot = snapshotJson ? safeParse(snapshotJson) : null;

  return {
    id: f.id,
    origen: f.origen,
    pdfPath: f.pdfPath,
    movimientoId: f.movimientoId,
    puntoVenta: f.puntoVenta,
    tipoComprobante: f.tipoComprobante,
    codigoComprobante: f.codigoComprobante,
    numero: f.numero,
    cae: f.cae,
    caeVencimiento: f.caeVencimiento,
    docTipo: f.docTipo,
    docNro: f.docNro,
    importeNeto: Number(f.importeNeto),
    importeIva: Number(f.importeIva),
    importeTotal: Number(f.importeTotal),
    fecha: f.fechaEmision ?? f.createdAt.toISOString().slice(0, 10),
    clienteNombre:
      (snapshot?.nombre as string | undefined) ?? cliente?.razonSocial ?? null,
    clienteEmail: cliente ? mailFactura(cliente) : null,
    clienteDomicilio:
      (snapshot?.domicilio as string | undefined) ??
      (cliente ? domicilioFiscal(cliente) || null : null),
    clienteCondicionIva:
      (snapshot?.condicionIva as CondicionIva | undefined) ??
      (cliente?.condicionIva as CondicionIva) ??
      null,
    motivo: [f.motivo, f.observaciones].filter(Boolean).join(" · ") || null,
    asociado: asociado
      ? {
          tipoComprobante: asociado.tipoComprobante,
          puntoVenta: asociado.puntoVenta,
          numero: asociado.numero,
        }
      : null,
    items: f.itemsJson
      ? (
          JSON.parse(f.itemsJson) as {
            descripcion: string;
            productoId: string | null;
            sku?: string;
            cantidad: number;
            precioNeto: number;
            precioBruto: number;
            ancla: "neto" | "bruto";
          }[]
        ).map((i) => ({
          producto: i.descripcion,
          sku:
            i.sku ??
            items.find((it) => it.productoId === i.productoId)?.sku ??
            "",
          cantidad: i.cantidad,
          precioNeto: i.precioNeto,
          precioBruto: i.precioBruto,
          ancla: i.ancla,
        }))
      : items.map((it) => ({
          producto: it.producto,
          sku: it.sku,
          ...itemPrecio(it),
        })),
    condicionVenta:
      f.condicionVenta ?? (mov ? condicionVenta(mov.medioPago) : null),
  };
}

function safeParse(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

/** Resumen para Inicio: facturas emitidas que todavía no se pudieron enviar. */
export async function facturasPendientesEnvio(): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(facturas)
    .where(
      and(eq(facturas.enviada, false), sql`${facturas.origen} = 'sistema'`),
    );
  return row?.n ?? 0;
}
