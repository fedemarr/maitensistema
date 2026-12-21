import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditoria,
  facturas,
  movimientos,
  movimientoItems,
  movimientoItemLotes,
  stockLotes,
  asientos,
} from "@/db/schema";
import { bloquearStock } from "@/features/stock/fefo";
import { completarPrecio, renglonNeto, round2 } from "@/features/afip/importes";
import type { importesPedido } from "./importes";
export async function actualizarVentaTienda(
  id: string,
  fin: ReturnType<typeof importesPedido>,
  items: {
    productoId: string;
    cantidad: number;
    precioBruto?: number;
    precioNeto?: number;
    precioAncla?: "bruto" | "neto";
  }[],
  clienteId: string,
  origen: string,
) {
  return db.transaction(async (tx) => {
    await bloquearStock(tx);
    const [m] = await tx
      .select()
      .from(movimientos)
      .where(eq(movimientos.id, id))
      .for("update");
    const f = await tx
      .select({ id: facturas.id })
      .from(facturas)
      .where(
        and(
          eq(facturas.movimientoId, id),
          sql`${facturas.tipoComprobante} in ('A','B','C')`,
        ),
      );
    if (!m) return ["Venta no encontrada."];
    const congelada = f.length > 0 || m.estadoFacturacion !== "pendiente";
    if (m.estado !== "vigente") return [];
    if (congelada && origen !== "migracion_envios") return [];
    const datos = {
      envioCobradoBruto: String(fin.envio),
      envioCobradoNeto: String(round2(fin.envio / 1.21)),
      envioDescripcion: fin.descripcion,
      envioCostoTienda:
        fin.costoTienda === null ? null : String(fin.costoTienda),
      envioOrigen: origen === "migracion_envios" ? "MIGRACION" : "TIENDANUBE",
      tiendanubeTotal: String(fin.total),
    };
    if (!congelada) {
      const existentes = await tx
        .select()
        .from(movimientoItems)
        .where(eq(movimientoItems.movimientoId, id));
      const cantidades = (xs: { productoId: string; cantidad: number }[]) => {
        const mapa = new Map<string, number>();
        xs.forEach((i) =>
          mapa.set(i.productoId, (mapa.get(i.productoId) ?? 0) + i.cantidad),
        );
        return [...mapa]
          .sort()
          .map((i) => i.join(":"))
          .join("|");
      };
      if (cantidades(existentes) !== cantidades(items))
        return [
          "Las unidades del pedido cambiaron. Revisá la venta y su stock antes de facturar.",
        ];
      for (const i of existentes) {
        const nuevos = items.filter((n) => n.productoId === i.productoId);
        const bruto = round2(
          nuevos.reduce(
            (a, n) =>
              a +
              n.cantidad *
                completarPrecio({
                  precioBruto: n.precioBruto,
                  precioNeto: n.precioNeto,
                  ancla: n.precioAncla,
                }).precioBruto,
            0,
          ) / nuevos.reduce((a, n) => a + n.cantidad, 0),
        );
        const par = completarPrecio({ precioBruto: bruto, ancla: "bruto" });
        await tx
          .update(movimientoItems)
          .set({
            precioBruto: String(par.precioBruto),
            precioNeto: String(par.precioNeto),
            precioAncla: "bruto",
            ingresoNeto: String(renglonNeto({ ...par, cantidad: i.cantidad })),
          })
          .where(eq(movimientoItems.id, i.id));
      }
    }
    await tx
      .update(movimientos)
      .set({ ...datos, ...(!congelada ? { clienteId } : {}) })
      .where(eq(movimientos.id, id));
    await tx
      .insert(auditoria)
      .values({
        accion: "editar",
        entidad: "movimiento",
        entidadId: id,
        datos: JSON.stringify({
          origen,
          envio: datos,
          soloRegistro: congelada,
        }),
      });
    return [];
  });
}
export async function cancelarVentaTienda(id: string) {
  return db.transaction(async (tx) => {
    await bloquearStock(tx);
    const [m] = await tx
      .select()
      .from(movimientos)
      .where(eq(movimientos.id, id))
      .for("update");
    if (!m || m.estado === "anulado") return true;
    const comprobantes = await tx
      .select({ id: facturas.id })
      .from(facturas)
      .where(eq(facturas.movimientoId, id));
    const contables = await tx
      .select({ id: asientos.id })
      .from(asientos)
      .where(eq(asientos.movimientoId, id));
    if (
      comprobantes.length ||
      contables.length ||
      m.estadoFacturacion !== "pendiente"
    )
      return false;
    const lineas = await tx
      .select({
        productoId: movimientoItems.productoId,
        loteId: movimientoItemLotes.loteId,
        cantidad: movimientoItemLotes.cantidad,
      })
      .from(movimientoItemLotes)
      .innerJoin(
        movimientoItems,
        eq(movimientoItems.id, movimientoItemLotes.itemId),
      )
      .where(eq(movimientoItems.movimientoId, id));
    for (const l of lineas)
      await tx
        .update(stockLotes)
        .set({
          unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito}+${l.cantidad}`,
        })
        .where(
          and(
            eq(stockLotes.productoId, l.productoId),
            eq(stockLotes.loteId, l.loteId),
          ),
        );
    await tx
      .update(movimientos)
      .set({ estado: "anulado" })
      .where(eq(movimientos.id, id));
    await tx
      .insert(auditoria)
      .values({
        accion: "editar",
        entidad: "movimiento",
        entidadId: id,
        datos: JSON.stringify({
          origen: "tiendanube",
          accion: "cancelacion_pedido",
        }),
      });
    return true;
  });
}
