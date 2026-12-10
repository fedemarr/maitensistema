import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  cuentasTesoreria,
  documentosTesoreria,
  movimientosTesoreria,
  extractoLineas,
  puntosControl,
  reglasConciliacion,
  proveedores,
  clientes,
  rubros,
  planCuentas,
  comprobantesProveedor,
  tesoreriaImputaciones,
} from "@/db/schema";
import { pendientes, saldoCuenta } from "./lib/ledger";
export async function datosTesoreria() {
  const [
    p,
    cuentas,
    documentos,
    sistema,
    extracto,
    puntos,
    reglas,
    prov,
    cli,
    conceptos,
    plan,
    comprobantes,
    imputaciones,
  ] = await Promise.all([
    pendientes(),
    db.select().from(cuentasTesoreria),
    db
      .select()
      .from(documentosTesoreria)
      .orderBy(desc(documentosTesoreria.fecha))
      .limit(500),
    db
      .select()
      .from(movimientosTesoreria)
      .orderBy(desc(movimientosTesoreria.fecha))
      .limit(2500),
    db
      .select()
      .from(extractoLineas)
      .orderBy(desc(extractoLineas.fecha))
      .limit(2500),
    db.select().from(puntosControl).orderBy(desc(puntosControl.fecha)),
    db.select().from(reglasConciliacion),
    db.select().from(proveedores),
    db.select().from(clientes),
    db.select().from(rubros),
    db.select().from(planCuentas),
    db
      .select()
      .from(comprobantesProveedor)
      .orderBy(desc(comprobantesProveedor.fechaEmision))
      .limit(500),
    db.select().from(tesoreriaImputaciones),
  ]);
  const saldos = await db
    .select({
      cuentaId: planCuentas.id,
      saldo: sql<string>`coalesce(sum(l.debe-l.haber),0)`,
    })
    .from(planCuentas)
    .leftJoin(sql`asiento_lineas l`, sql`l.cuenta_id=${planCuentas.id}`)
    .groupBy(planCuentas.id);
  const creditosNc = await db.execute<{ clienteId: string; importe: string }>(
    sql`select coalesce(f.cliente_id,m.cliente_id) "clienteId",sum(greatest(0,f.cobrado-f.importe_total+coalesce((select sum(n.importe_total) from facturas n where n.comprobante_asociado_id=f.id and n.tipo_comprobante like 'NC%'),0)))::text importe from facturas f left join movimientos m on m.id=f.movimiento_id where f.tipo_comprobante in ('A','B','C') group by coalesce(f.cliente_id,m.cliente_id)`,
  );
  return {
    ...p,
    creditosNc,
    cuentas: cuentas.map((c) => ({
      ...c,
      saldo: Number(
        saldos.find((s) => s.cuentaId === c.cuentaContableId)?.saldo ?? 0,
      ),
    })),
    documentos,
    sistema,
    extracto,
    puntos,
    reglas,
    proveedores: prov,
    clientes: cli,
    rubros: conceptos,
    plan,
    comprobantes,
    imputaciones,
  };
}
export type DatosTesoreria = Awaited<ReturnType<typeof datosTesoreria>>;
export async function documentoCompleto(id: string) {
  const doc = await db.query.documentosTesoreria.findFirst({
    where: eq(documentosTesoreria.id, id),
  });
  if (!doc) return null;
  const [medios, imputaciones] = await Promise.all([
    db
      .select()
      .from(movimientosTesoreria)
      .where(eq(movimientosTesoreria.documentoId, id)),
    db
      .select()
      .from(tesoreriaImputaciones)
      .where(eq(tesoreriaImputaciones.documentoId, id)),
  ]);
  return { ...doc, medios, imputaciones };
}
export { saldoCuenta };
