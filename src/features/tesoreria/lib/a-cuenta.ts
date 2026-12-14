import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import { documentosTesoreria, facturas, movimientos } from "@/db/schema";
import type { Tx } from "@/features/finanzas/lib/posting";

import { crearDocumento, pendientes } from "./ledger";
import { dinero } from "../schema";

/**
 * Adenda v1.12 §4 (D-57 / D-87): cuando una venta recibe su comprobante, el pago
 * a cuenta que el cliente ya había hecho (p. ej. cobró en la visita de
 * consignación, antes de la factura) se imputa solo a ese comprobante. Nati no
 * hace nada distinto: la factura nace cobrada (o parcial).
 *
 * Usa el mismo camino que un recibo "con saldo a cuenta" de Tesorería (sin
 * medios de pago): imputación + asiento neutro + CC.
 */
export async function imputarCreditoACuenta(
  tx: Tx,
  movimientoId: string,
  actorId: string | null,
): Promise<string | null> {
  if (!actorId) return null; // Tesorería exige quién: lo automático sin usuario lo imputa Nati.
  const mov = await tx.query.movimientos.findFirst({
    where: eq(movimientos.id, movimientoId),
    columns: {
      clienteId: true,
      estadoFacturacion: true,
      medioPago: true,
      fecha: true,
    },
  });
  if (!mov?.clienteId || !mov.estadoFacturacion) return null;
  if (mov.estadoFacturacion === "pendiente") return null;

  // Crédito disponible del cliente (recibos con importe a cuenta sin usar).
  const [credito] = await tx
    .select({
      n: sql<string>`coalesce(sum(${documentosTesoreria.aCuenta} - ${documentosTesoreria.creditoUsado}), 0)`,
    })
    .from(documentosTesoreria)
    .where(
      and(
        inArray(documentosTesoreria.tipo, ["recibo", "devolucion_cliente"]),
        eq(documentosTesoreria.terceroId, mov.clienteId),
        eq(documentosTesoreria.estado, "confirmado"),
      ),
    );
  const disponible = dinero(Number(credito?.n ?? 0));
  if (disponible <= 0) return null;

  // El comprobante de la venta, tal como lo lista Cobranzas.
  const f = await tx.query.facturas.findFirst({
    where: and(
      eq(facturas.movimientoId, movimientoId),
      inArray(facturas.tipoComprobante, ["A", "B", "C"]),
    ),
    columns: { id: true },
  });
  const objetivo = f
    ? { id: f.id, clase: "factura" as const }
    : { id: movimientoId, clase: "movimiento" as const };
  const p = await pendientes(tx);
  const pend = p.ventas.find(
    (v) => v.id === objetivo.id && v.clase === objetivo.clase,
  );
  if (!pend || pend.pendiente <= 0) return null;

  const importe = dinero(Math.min(disponible, pend.pendiente));
  const hoy = new Date().toISOString().slice(0, 10);
  return crearDocumento(
    tx,
    {
      tipo: "recibo",
      terceroId: mov.clienteId,
      fecha: hoy < mov.fecha ? mov.fecha : hoy,
      descripcion: "Imputación automática de pago a cuenta",
      imputaciones: [{ ...objetivo, importe }],
      medios: [],
      diferenciaTipo: "abierta",
      comisionIva: false,
      creditoUsado: importe,
      confirmarSaldo: false,
    },
    actorId,
  );
}
