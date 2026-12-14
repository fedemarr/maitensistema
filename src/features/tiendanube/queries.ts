import "server-only";

import { and, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { integraciones, movimientos, pedidosTiendanube } from "@/db/schema";

export const PROVEEDOR = "tiendanube";

export type IntegracionTN = {
  estado: string;
  storeId: string | null;
  scope: string | null;
  ultimoSync: string | null;
  datos: Record<string, unknown> | null;
};

export async function getIntegracionTN(): Promise<IntegracionTN | null> {
  const row = await db.query.integraciones.findFirst({
    where: eq(integraciones.proveedor, PROVEEDOR),
  });
  if (!row) return null;
  return {
    estado: row.estado,
    storeId: row.storeId,
    scope: row.scope,
    ultimoSync: row.ultimoSync ? row.ultimoSync.toISOString() : null,
    datos: row.datos ? safe(row.datos) : null,
  };
}

/** Devuelve las credenciales si la integración está conectada, o null. */
export async function credencialesTN(): Promise<{
  storeId: string;
  token: string;
} | null> {
  const row = await db.query.integraciones.findFirst({
    where: eq(integraciones.proveedor, PROVEEDOR),
  });
  if (row?.estado === "conectado" && row.storeId && row.accessToken) {
    return { storeId: row.storeId, token: row.accessToken };
  }
  return null;
}

function safe(s: string): Record<string, unknown> | null {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export type PedidoTN = {
  id: string;
  orderId: string;
  numero: number | null;
  fechaPedido: string | null;
  comprador: string | null;
  total: number;
  estadoPago: string | null;
  estadoTienda: string | null;
  resultado: string;
  avisos: string[];
  error: string | null;
  movimientoId: string | null;
  estadoFacturacion: string | null;
  ultimoOrigen: string | null;
  intentos: number;
  revisado: boolean;
  recibido: string;
  actualizado: string;
};

const CON_PROBLEMA = ["cargado_con_aviso", "sin_cargar", "error"];

/** Pedidos registrados (últimos 90 días + cualquier problema sin revisar). */
export async function pedidosTN(): Promise<PedidoTN[]> {
  const desde = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .select({
      p: pedidosTiendanube,
      estadoFacturacion: movimientos.estadoFacturacion,
    })
    .from(pedidosTiendanube)
    .leftJoin(movimientos, eq(movimientos.id, pedidosTiendanube.movimientoId))
    .where(
      or(
        gte(pedidosTiendanube.fechaPedido, desde),
        isNull(pedidosTiendanube.fechaPedido),
        and(
          inArray(pedidosTiendanube.resultado, CON_PROBLEMA),
          isNull(pedidosTiendanube.revisadoEn),
        ),
      ),
    )
    .orderBy(desc(pedidosTiendanube.fechaPedido), desc(pedidosTiendanube.createdAt));
  return rows.map(({ p, estadoFacturacion }) => ({
    id: p.id,
    orderId: p.orderId,
    numero: p.numero,
    fechaPedido: p.fechaPedido,
    comprador: p.comprador,
    total: Number(p.total),
    estadoPago: p.estadoPago,
    estadoTienda: p.estadoTienda,
    resultado: p.resultado,
    avisos: (() => {
      try {
        return JSON.parse(p.avisos) as string[];
      } catch {
        return [];
      }
    })(),
    error: p.error,
    movimientoId: p.movimientoId,
    estadoFacturacion,
    ultimoOrigen: p.ultimoOrigen,
    intentos: p.intentos,
    revisado: !!p.revisadoEn,
    recibido: p.createdAt.toISOString(),
    actualizado: p.updatedAt.toISOString(),
  }));
}

/** Aviso de Inicio: pedidos con problema sin revisar y señales de integración caída. */
export async function alertasTN() {
  const [row, [c]] = await Promise.all([
    db.query.integraciones.findFirst({ where: eq(integraciones.proveedor, PROVEEDOR) }),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(pedidosTiendanube)
      .where(
        and(
          inArray(pedidosTiendanube.resultado, CON_PROBLEMA),
          isNull(pedidosTiendanube.revisadoEn),
        ),
      ),
  ]);
  const datos = row?.datos ? (safe(row.datos) ?? {}) : {};
  const firma = datos.firmaInvalida as { fecha?: string } | undefined;
  const ultimo = datos.ultimoWebhook as { fecha?: string } | undefined;
  return {
    conectada: row?.estado === "conectado",
    conProblema: c?.n ?? 0,
    // Firmas rechazadas después del último webhook aceptado = los pedidos no están entrando.
    firmaRechazada: !!firma?.fecha && (!ultimo?.fecha || firma.fecha > ultimo.fecha),
  };
}
