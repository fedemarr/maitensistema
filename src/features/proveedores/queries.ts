import "server-only";
import { saldosPorTipo } from "@/features/cc/queries";

import { and, count, desc, eq, sql } from "drizzle-orm";

import { db } from "@/db";
import { comprasInsumo, lotes, proveedores, rubros } from "@/db/schema";
import { historialCc, saldoEntidad } from "@/features/cc/queries";

export async function listProveedores(q?: string) {
  const rows = await db
    .select({ proveedor: proveedores, concepto: rubros.nombre })
    .from(proveedores)
    .leftJoin(rubros, eq(rubros.id, proveedores.rubroHabitualId))
    .orderBy(proveedores.nombre);
  const totales = await db.execute<{
    id: string;
    comprado: string;
    saldo: string;
    vencido: string;
    proximo: string | null;
  }>(
    sql`select p.id,coalesce(sum(c.total) filter(where c.fecha_emision>=current_date-interval '12 months'),0)::text comprado,coalesce(sum(c.total-c.pagado),0)::text saldo,coalesce(sum(c.total-c.pagado) filter(where c.vencimiento<current_date),0)::text vencido,min(c.vencimiento) filter(where c.pagado<c.total)::text proximo from proveedores p left join comprobantes_proveedor c on c.proveedor_id=p.id and c.estado='confirmado' group by p.id`,
  );
  const saldos = await saldosPorTipo("proveedor");
  return rows
    .map(({ proveedor: p, concepto }) => {
      const t = totales.find((t) => t.id === p.id);
      return {
        ...p,
        concepto,
        comprado: Number(t?.comprado ?? 0),
        saldoCc: saldos.get(p.id) ?? 0,
        vencido: Number(t?.vencido ?? 0),
        proximo: t?.proximo ?? null,
      };
    })
    .filter(
      (p) =>
        !q ||
        [p.nombre, p.nombreFantasia, p.cuit, p.alias]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
    );
}
export type ProveedorListItem = Awaited<
  ReturnType<typeof listProveedores>
>[number];

export type Proveedor = NonNullable<Awaited<ReturnType<typeof getProveedor>>>;

export async function getProveedor(id: string) {
  return db.query.proveedores.findFirst({
    where: eq(proveedores.id, id),
  });
}

/** Nombre ya usado por otro proveedor (validación de unicidad, case-insensitive). */
export async function nombreEnUso(
  nombre: string,
  exceptId?: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: proveedores.id })
    .from(proveedores)
    .where(
      and(
        sql`lower(${proveedores.nombre}) = lower(${nombre})`,
        exceptId ? sql`${proveedores.id} != ${exceptId}` : undefined,
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** Cuenta cuántas compras de insumo referencian a este proveedor. */
export async function contarMovimientosDeProveedor(
  proveedorId: string,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(comprasInsumo)
    .where(eq(comprasInsumo.proveedorId, proveedorId));
  return row?.n ?? 0;
}

/** Ficha: saldo de cuenta corriente, su historial y las compras al proveedor. */
export async function fichaProveedor(id: string) {
  const [saldoCc, cc, compras] = await Promise.all([
    saldoEntidad("proveedor", id),
    historialCc("proveedor", id),
    db
      .select({
        id: comprasInsumo.id,
        fecha: comprasInsumo.fecha,
        total: comprasInsumo.total,
        medioPago: comprasInsumo.medioPago,
        lote: lotes.nombre,
      })
      .from(comprasInsumo)
      .leftJoin(lotes, eq(comprasInsumo.loteId, lotes.id))
      .where(eq(comprasInsumo.proveedorId, id))
      .orderBy(desc(comprasInsumo.fecha)),
  ]);
  return { saldoCc, cc, compras };
}
