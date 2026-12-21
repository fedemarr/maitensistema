import { itemEnvio } from "@/features/facturacion/envio";
import "server-only";

import { and, eq, inArray, ne } from "drizzle-orm";

import {
  asientoLineas,
  asientos,
  clientes,
  facturas,
  movimientoItems,
  movimientos,
} from "@/db/schema";
import {
  generarAsientoMovimiento,
  type Tx,
} from "@/features/finanzas/lib/posting";
import { imputarCreditoACuenta } from "@/features/tesoreria/lib/a-cuenta";
import { nombreCliente } from "@/features/clientes/schema";
import { importesComprobante, type PrecioAncla } from "../importes";
import {
  ERROR_PV_SISTEMA,
  avisoTipoExterna,
  numeroComprobante,
  TIPOS_ORIGINALES,
  type EstadoFacturacion,
  type FacturaExternaData,
} from "../schema";
import { CBTE_TIPO } from "./wsfe";

/** Punto de venta del sistema (D-35): parámetro de configuración, no un número fijo. */
export function puntoVentaSistema(): number {
  return Number(process.env.AFIP_PUNTO_VENTA ?? "0") || 3;
}

const CODIGO_EXTERNA: Record<string, number> = {
  A: CBTE_TIPO.facturaA,
  B: CBTE_TIPO.facturaB,
  C: 11, // Factura C (código AFIP 11) — solo como externa.
};

const fmtFecha = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Validaciones de una factura externa (§3.3). Devuelve los errores que
 * bloquean y, aparte, el aviso de tipo (que deja seguir si se confirma).
 */
export async function validarExterna(
  tx: Tx,
  movimientoId: string | null,
  d: FacturaExternaData,
  cliente: { nombre: string; condicionIva: string | null },
): Promise<{ errores: string[]; aviso: string | null }> {
  const errores: string[] = [];
  if (d.puntoVenta === puntoVentaSistema())
    errores.push(ERROR_PV_SISTEMA(d.puntoVenta));

  const dup = await tx
    .select({
      movimientoId: facturas.movimientoId,
      fecha: movimientos.fecha,
      razonSocial: clientes.razonSocial,
      nombreFantasia: clientes.nombreFantasia,
    })
    .from(facturas)
    .innerJoin(movimientos, eq(movimientos.id, facturas.movimientoId))
    .leftJoin(clientes, eq(clientes.id, movimientos.clienteId))
    .where(
      and(
        eq(facturas.tipoComprobante, d.tipoComprobante),
        eq(facturas.puntoVenta, d.puntoVenta),
        eq(facturas.numero, d.numero),
        ...(movimientoId ? [ne(facturas.movimientoId, movimientoId)] : []),
      ),
    )
    .limit(1);
  if (dup[0]) {
    const quien = dup[0].razonSocial
      ? nombreCliente({
          razonSocial: dup[0].razonSocial,
          nombreFantasia: dup[0].nombreFantasia,
        })
      : "sin cliente";
    errores.push(
      `La ${numeroComprobante(d.tipoComprobante, d.puntoVenta, d.numero)} ya está cargada en la venta del ${fmtFecha(dup[0].fecha)} a ${quien}.`,
    );
  }

  const aviso = avisoTipoExterna(
    d.tipoComprobante,
    cliente.condicionIva,
    cliente.nombre,
  );
  if (aviso && !d.confirmaTipo)
    errores.push(`${aviso} Si es así, marcá "Es correcto igual".`);
  return { errores, aviso };
}

/** Cliente de un movimiento, para las validaciones y el doc del receptor. */
export async function clienteDeMovimiento(tx: Tx, movimientoId: string) {
  const [m] = await tx
    .select({
      razonSocial: clientes.razonSocial,
      nombreFantasia: clientes.nombreFantasia,
      condicionIva: clientes.condicionIva,
      docTipo: clientes.docTipo,
      docNumero: clientes.docNumero,
    })
    .from(movimientos)
    .leftJoin(clientes, eq(clientes.id, movimientos.clienteId))
    .where(eq(movimientos.id, movimientoId));
  return {
    nombre: m?.razonSocial
      ? nombreCliente({
          razonSocial: m.razonSocial,
          nombreFantasia: m.nombreFantasia,
        })
      : "El cliente",
    condicionIva: m?.condicionIva ?? null,
    docTipo: m?.docTipo ?? "sin_doc",
    docNumero: m?.docNumero ?? null,
  };
}

/**
 * Inserta (o corrige) la factura externa de un movimiento. Los importes salen
 * de los ítems (neto × 1,21), igual que una del sistema.
 */
export async function guardarExterna(
  tx: Tx,
  movimientoId: string,
  d: FacturaExternaData,
  actorId: string | null,
  pdfPath?: string | null,
): Promise<string> {
  const items = await tx
    .select({
      cantidad: movimientoItems.cantidad,
      precioNeto: movimientoItems.precioNeto,
      precioBruto: movimientoItems.precioBruto,
      precioAncla: movimientoItems.precioAncla,
    })
    .from(movimientoItems)
    .where(eq(movimientoItems.movimientoId, movimientoId));
  const movimientoEnvio = await tx.query.movimientos.findFirst({
    where: eq(movimientos.id, movimientoId),
  });
  const precios = items.map((it) => ({
    cantidad: it.cantidad,
    precioNeto: Number(it.precioNeto ?? 0),
    precioBruto: Number(it.precioBruto ?? 0),
    ancla: it.precioAncla as PrecioAncla,
  }));
  if (movimientoEnvio && Number(movimientoEnvio.envioCobradoBruto) > 0)
    precios.push(itemEnvio(movimientoEnvio));
  const imp = importesComprobante(d.tipoComprobante, precios);
  const cli = await clienteDeMovimiento(tx, movimientoId);
  const digitos = (cli.docNumero ?? "").replace(/\D/g, "");
  const docTipo =
    cli.docTipo === "cuit" && digitos.length === 11
      ? 80
      : cli.docTipo === "dni" && digitos
        ? 96
        : 99;

  const movCliente = await tx.query.movimientos.findFirst({
    where: eq(movimientos.id, movimientoId),
    columns: { clienteId: true },
  });
  const valores = {
    clienteId: movCliente?.clienteId,
    puntoVenta: d.puntoVenta,
    tipoComprobante: d.tipoComprobante,
    codigoComprobante: CODIGO_EXTERNA[d.tipoComprobante],
    numero: d.numero,
    fechaEmision: d.fechaEmision,
    docTipo,
    docNro: docTipo === 99 ? "0" : digitos,
    importeNeto: String(imp.neto),
    importeIva: String(imp.iva),
    importeTotal: String(imp.total),
    ...(pdfPath !== undefined ? { pdfPath } : {}),
  };

  const existente = await tx.query.facturas.findFirst({
    where: and(
      eq(facturas.movimientoId, movimientoId),
      eq(facturas.origen, "externa"),
      inArray(facturas.tipoComprobante, TIPOS_ORIGINALES),
    ),
    columns: { id: true },
  });
  if (existente) {
    await tx
      .update(facturas)
      .set({ ...valores, updatedAt: new Date() })
      .where(eq(facturas.id, existente.id));
    return existente.id;
  }
  const [row] = await tx
    .insert(facturas)
    .values({
      movimientoId,
      ...valores,
      origen: "externa",
      emitidoPor: actorId,
    })
    .returning({ id: facturas.id });
  return row.id;
}

/** Fija el estado de facturación (con quién y cuándo, para la columna). */
export async function fijarEstado(
  tx: Tx,
  movimientoId: string,
  estado: EstadoFacturacion,
  actorId: string | null,
) {
  await tx
    .update(movimientos)
    .set({
      estadoFacturacion: estado,
      facturacionPor: actorId,
      facturacionEn: new Date(),
    })
    .where(eq(movimientos.id, movimientoId));
}

/**
 * Regenera el asiento de la venta (adenda v1.5 §5): al pasar a / desde "sin
 * comprobante" cambia el IVA débito, y la externa lleva su número de referencia.
 * Solo toca el asiento del hecho (origen "movimiento"), nunca los de NC o cobros.
 */
export async function reasentarVenta(
  tx: Tx,
  movimientoId: string,
  actorId: string | null,
) {
  const viejos = await tx
    .select({ id: asientos.id })
    .from(asientos)
    .where(
      and(
        eq(asientos.movimientoId, movimientoId),
        eq(asientos.origen, "movimiento"),
      ),
    );
  for (const a of viejos) {
    await tx.delete(asientoLineas).where(eq(asientoLineas.asientoId, a.id));
    await tx.delete(asientos).where(eq(asientos.id, a.id));
  }
  const asientoId=await generarAsientoMovimiento(tx, movimientoId, actorId);
  // Adenda v1.12 §4: si el cliente pagó a cuenta antes del comprobante, se imputa solo.
  await imputarCreditoACuenta(tx, movimientoId, actorId);
  return asientoId;
}
