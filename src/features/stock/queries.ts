import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  configuracionStock,
  consignaciones,
  clientes,
  lotes,
  productos,
  stockLotes,
  conteosStock,
  conteoLineas,
  motivosAjuste,
  perfiles,
} from "@/db/schema";
import { diasRestantes, estadoLote } from "./schema";

export type EstadoStock = "ok" | "cerca" | "reponer" | "sin";
export function estadoDe(deposito: number, minimo: number): EstadoStock {
  return deposito <= 0
    ? "sin"
    : minimo > 0 && deposito <= minimo
      ? "reponer"
      : minimo > 0 && deposito < minimo * 1.25
        ? "cerca"
        : "ok";
}
export async function configStock() {
  const [c] = await db.select().from(configuracionStock);
  return (
    c ?? {
      id: 1,
      umbralAmarilloDias: 90,
      umbralRojoDias: 30,
      vencidoBloquea: true,
      elaboracionOrigen: "CIERRE_ORDEN",
    }
  );
}
export async function listStockProductos() {
  const [prods, saldos, consig, cfg] = await Promise.all([
    db
      .select()
      .from(productos)
      .where(eq(productos.esInsumo, false))
      .orderBy(asc(productos.nombre)),
    db
      .select({ stock: stockLotes, lote: lotes })
      .from(stockLotes)
      .innerJoin(lotes, eq(stockLotes.loteId, lotes.id)),
    db
      .select({ c: consignaciones, cliente: clientes.razonSocial })
      .from(consignaciones)
      .innerJoin(clientes, eq(clientes.id, consignaciones.clienteId)),
    configStock(),
  ]);
  return prods.map((p) => {
    const keys = new Set([
      ...saldos
        .filter((s) => s.stock.productoId === p.id)
        .map((s) => s.lote.id),
      ...consig.filter((c) => c.c.productoId === p.id).map((c) => c.c.loteId),
    ]);
    const ls = [...keys]
      .map((id) => {
        const s = saldos.find(
          (s) => s.stock.productoId === p.id && s.lote.id === id,
        );
        const cs = consig
          .filter((c) => c.c.productoId === p.id && c.c.loteId === id)
          .map((c) => ({
            id: c.c.id,
            clienteId: c.c.clienteId,
            cliente: c.cliente,
            unidades: Math.max(
              0,
              c.c.entregadas - c.c.vendidas - c.c.devueltas,
            ),
          }))
          .filter((c) => c.unidades > 0);
        const enConsignacion = cs.reduce((a, c) => a + c.unidades, 0),
          enDeposito = s?.stock.unidadesEnDeposito ?? 0;
        return {
          id,
          lote: s?.lote.nombre ?? "Lote sin depósito",
          elaboracion: s?.lote.fechaElaboracion ?? null,
          vencimiento: s?.lote.fechaVencimiento ?? null,
          origen: s?.lote.vencimientoOrigen ?? "PENDIENTE",
          unidades: enDeposito,
          enDeposito,
          enConsignacion,
          total: enDeposito + enConsignacion,
          dias: diasRestantes(s?.lote.fechaVencimiento ?? null),
          estado: estadoLote(
            s?.lote.fechaVencimiento ?? null,
            cfg.umbralAmarilloDias,
            cfg.umbralRojoDias,
          ),
          clientes: cs,
        };
      })
      .sort(
        (a, b) =>
          (a.vencimiento ?? "9999").localeCompare(b.vencimiento ?? "9999") ||
          a.lote.localeCompare(b.lote, "es", { numeric: true }),
      );
    const enDeposito = ls.reduce((a, l) => a + l.enDeposito, 0),
      enConsignacion = ls.reduce((a, l) => a + l.enConsignacion, 0);
    return {
      id: p.id,
      nombre: p.nombre,
      sku: p.sku,
      presentacion: p.presentacion,
      activo: p.activo,
      ppp: Number(p.ppp),
      minimo: p.stockMinimo,
      vidaUtilMeses: p.vidaUtilMeses,
      enDeposito,
      enConsignacion,
      totalPropio: enDeposito + enConsignacion,
      estado: estadoDe(enDeposito, p.stockMinimo),
      valorACosto: (enDeposito + enConsignacion) * Number(p.ppp),
      lotes: ls,
    };
  });
}
export type StockProducto = Awaited<
  ReturnType<typeof listStockProductos>
>[number];
export type LoteDeposito = StockProducto["lotes"][number];
export function indicadoresStock(rows: StockProducto[]) {
  const ls = rows.flatMap((p) =>
    p.lotes.filter((l) => l.total > 0).map((l) => ({ ...l, ppp: p.ppp })),
  );
  const proximos = ls.filter(
      (l) => l.estado === "proximo" || l.estado === "urgente",
    ),
    vencidos = ls.filter((l) => l.estado === "vencido");
  return {
    enDeposito: rows.reduce((a, p) => a + p.enDeposito, 0),
    enConsignacion: rows.reduce((a, p) => a + p.enConsignacion, 0),
    bajoMinimo: rows.filter((p) => p.estado === "reponer" || p.estado === "sin")
      .length,
    valorInventario: rows.reduce((a, p) => a + p.valorACosto, 0),
    proximos: proximos.reduce((a, l) => a + l.total, 0),
    lotesProximos: proximos.length,
    vencidos: vencidos.reduce((a, l) => a + l.total, 0),
    lotesVencidos: vencidos.length,
    riesgo: ls
      .filter((l) => l.estado === "vencido" || l.estado === "urgente")
      .reduce((a, l) => a + l.total * l.ppp, 0),
  };
}
export async function historialStock() {
  const [conteos, lineas, motivos] = await Promise.all([
    db
      .select({ c: conteosStock, usuario: perfiles.nombre })
      .from(conteosStock)
      .innerJoin(perfiles, eq(perfiles.id, conteosStock.usuarioId))
      .orderBy(desc(conteosStock.createdAt)),
    db
      .select({
        l: conteoLineas,
        producto: productos.nombre,
        lote: lotes.nombre,
      })
      .from(conteoLineas)
      .innerJoin(productos, eq(productos.id, conteoLineas.productoId))
      .innerJoin(lotes, eq(lotes.id, conteoLineas.loteId)),
    db.select().from(motivosAjuste),
  ]);
  return conteos.map(({ c, usuario }) => ({
    ...c,
    usuario,
    lineas: lineas
      .filter((l) => l.l.conteoId === c.id)
      .map(({ l, producto, lote }) => ({
        ...l,
        producto,
        lote,
        motivo:
          motivos.find((m) => m.id === l.motivoId)?.nombre ?? "Sin diferencia",
      })),
  }));
}
export type ConteoVista = Awaited<ReturnType<typeof historialStock>>[number];
export async function consistenciaStock() {
  // Venta consignada no toca depósito; anulados tampoco. Ajuste guarda signo.
  return db.execute<{
    productoId: string;
    loteId: string;
    producto: string;
    lote: string;
    materializado: number;
    segunMovimientos: number;
    diferencia: number;
  }>(sql`
    with deltas as (select i.producto_id,l.lote_id,sum(case
      when m.estado='anulado' or m.tipo='venta_consignacion' then 0
      when m.tipo in ('produccion','devolucion_consignacion') then l.cantidad
      when m.tipo='ajuste' then case when i.cantidad<0 then -abs(l.cantidad) else abs(l.cantidad) end else -l.cantidad end)::int unidades
      from movimiento_item_lotes l join movimiento_items i on i.id=l.item_id join movimientos m on m.id=i.movimiento_id group by i.producto_id,l.lote_id)
    select s.producto_id as "productoId",s.lote_id as "loteId",p.nombre producto,l.nombre lote,s.unidades_en_deposito materializado,
      coalesce(d.unidades,0)::int as "segunMovimientos",(s.unidades_en_deposito-coalesce(d.unidades,0))::int diferencia
    from stock_lotes s join productos p on p.id=s.producto_id join lotes l on l.id=s.lote_id
    left join deltas d on d.producto_id=s.producto_id and d.lote_id=s.lote_id order by p.nombre,l.nombre`);
}
