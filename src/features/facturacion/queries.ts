import "server-only";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import {
  facturas,
  clientes,
  productos,
  movimientos,
  movimientoItems,
  borradoresFactura,
  stockLotes,
  preciosVenta,
} from "@/db/schema";
export async function datosFacturacion() {
  const [comprobantes, cli, prod, ventas, items, borradores, stock, precios] =
    await Promise.all([
      db
        .select()
        .from(facturas)
        .orderBy(desc(facturas.fechaEmision), desc(facturas.createdAt))
        .limit(1500),
      db.select().from(clientes),
      db.select().from(productos),
      db.select().from(movimientos),
      db.select().from(movimientoItems),
      db.select().from(borradoresFactura),
      db.select().from(stockLotes),
      db.select().from(preciosVenta),
    ]);
  return {
    comprobantes: comprobantes.map((f) => ({
      ...f,
      clienteId:
        f.clienteId ??
        ventas.find((v) => v.id === f.movimientoId)?.clienteId ??
        null,
    })),
    clientes: cli,
    productos: prod
      .filter((p) => p.activo && !p.esInsumo)
      .map((p) => ({
        ...p,
        stock: stock
          .filter((s) => s.productoId === p.id)
          .reduce((a, s) => a + s.unidadesEnDeposito, 0),
        precio:
          precios.find(
            (v) =>
              v.productoId === p.id &&
              !v.vigenteHasta &&
              v.tipoLista === "retail",
          )?.precioNeto ?? "0",
      })),
    ventas: ventas.filter(
      (v) => v.estadoFacturacion === "pendiente" && v.estado === "vigente",
    ),
    items,
    borradores,
  };
}
export type DatosFacturacion = Awaited<ReturnType<typeof datosFacturacion>>;
