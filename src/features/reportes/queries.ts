import "server-only";

import { eq, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  bajasInsumo,
  movimientoItems,
  movimientos,
  ordenesProduccion,
  productos,
  stockLotes,
} from "@/db/schema";
import { costosFijosDelMes } from "@/features/costos-fijos/queries";

export type MesEERR = {
  ingresosEnvios: number;
  costoEnvios: number;
  resultadoEnvios: number;
  otrosIngresos: number;
  mes: string; // YYYY-MM
  unidades: number;
  ingresos: number;
  cmv: number;
  bruto: number;
  margen: number | null;
  desvios: number; // ahorro positivo
  coBranding: number;
  salidasNoVenta: number;
  perdidaInsumos: number;
  antesCostosFijos: number;
  costosFijos: number;
  ebit: number;
};

export type FilaProducto = {
  producto: string;
  unidades: number;
  ingresos: number;
  cmv: number;
  bruto: number;
  margen: number | null;
  stock: number;
  mesesStock: number | null;
  pctConsumido: number | null;
};

export type FilaTipo = { tipo: string; unidades: number; valorCosto: number };

export type FilaCostoFijo = { categoria: string; monto: number };

export type Reporte = {
  meses: MesEERR[];
  mesActual: string;
  porProducto: FilaProducto[];
  porTipo: FilaTipo[];
  costosFijosPorCategoria: FilaCostoFijo[];
  presupuesto: number;
  sinRespaldoFiscal: number;
  otrosIngresos: number;
};

function calcMes(
  base: Omit<
    MesEERR,
    "bruto" | "margen" | "antesCostosFijos" | "ebit" | "resultadoEnvios"
  > & {
    costosFijos: number;
  },
): MesEERR {
  const bruto = base.ingresos - base.cmv;
  const antes =
    bruto +
    base.otrosIngresos +
    base.ingresosEnvios -
    base.costoEnvios +
    base.desvios -
    base.coBranding -
    base.salidasNoVenta -
    base.perdidaInsumos;
  return {
    ...base,
    resultadoEnvios: base.ingresosEnvios - base.costoEnvios,
    bruto,
    margen: base.ingresos ? bruto / base.ingresos : null,
    antesCostosFijos: antes,
    ebit: antes - base.costosFijos,
  };
}

/** Reporte económico completo. `mes` = YYYY-MM (default: último con datos). */
export async function getReporte(mes?: string): Promise<Reporte> {
  const mesExpr = sql<string>`to_char(${movimientos.fecha}, 'YYYY-MM')`;

  // Ventas por mes.
  const ventas = await db
    .select({
      mes: mesExpr,
      unidades: sql<number>`coalesce(sum(abs(${movimientoItems.cantidad})), 0)`,
      ingresos: sql<number>`coalesce(sum(${movimientoItems.ingresoNeto}), 0)`,
      cmv: sql<number>`coalesce(sum(${movimientoItems.costo}), 0)`,
    })
    .from(movimientoItems)
    .innerJoin(movimientos, eq(movimientoItems.movimientoId, movimientos.id))
    .where(
      sql`${movimientos.tipo} in ('venta', 'venta_consignacion') and ${movimientos.estado}<>'anulado'`,
    )
    .groupBy(mesExpr);

  // Co-branding y salidas no-venta por mes.
  const otros = await db
    .select({
      mes: mesExpr,
      cobrand: sql<number>`coalesce(sum(case when ${movimientos.tipo} = 'co_branding' then ${movimientoItems.costo} else 0 end), 0)`,
      noVenta: sql<number>`coalesce(sum(case when ${movimientos.tipo} in ('canje','presentacion','regalo','rotura','sorteo','tester','influencer','prueba') then ${movimientoItems.costo}
        when ${movimientos.tipo} = 'ajuste' and ${movimientoItems.cantidad} < 0 then ${movimientoItems.costo}
        else 0 end), 0)`,
    })
    .from(movimientoItems)
    .innerJoin(movimientos, eq(movimientoItems.movimientoId, movimientos.id))
    .groupBy(mesExpr);

  // Desvíos de producción (órdenes cerradas) por mes de cierre.
  const desv = await db
    .select({
      mes: sql<string>`to_char(${ordenesProduccion.fechaCierre}, 'YYYY-MM')`,
      desvMp: sql<number>`coalesce(sum(${ordenesProduccion.desvioMp}), 0)`,
      desvFab: sql<number>`coalesce(sum(${ordenesProduccion.desvioFabricacion}), 0)`,
    })
    .from(ordenesProduccion)
    .where(eq(ordenesProduccion.estado, "cerrada"))
    .groupBy(sql`to_char(${ordenesProduccion.fechaCierre}, 'YYYY-MM')`);

  // Pérdida por insumos (bajas) por mes.
  const bajas = await db
    .select({
      mes: sql<string>`to_char(${bajasInsumo.fecha}, 'YYYY-MM')`,
      monto: sql<number>`coalesce(sum(${bajasInsumo.monto}), 0)`,
    })
    .from(bajasInsumo)
    .groupBy(sql`to_char(${bajasInsumo.fecha}, 'YYYY-MM')`);

  const reales = await db.execute<{
    mes: string;
    gasto: string;
    sin_respaldo: string;
  }>(
    sql`select periodo_devengado mes,coalesce(sum(c.neto),0)::text gasto,coalesce(sum(c.total) filter(where c.sin_respaldo_fiscal),0)::text sin_respaldo from comprobantes_proveedor c join rubros r on r.id=c.rubro_id where c.estado='confirmado' and r.tipo='GASTO' group by periodo_devengado`,
  );
  const extra = await db.execute<{
    mes: string;
    ingreso: string;
    producto_nc: string;
    envio_nc: string;
  }>(
    sql`select to_char(coalesce(f.fecha_emision,f.created_at::date),'YYYY-MM') mes,coalesce(sum(l.haber-l.debe) filter(where p.codigo='4.1.2'),0)::text ingreso,coalesce(sum(l.haber-l.debe) filter(where p.codigo='4.1.1' and f.tipo_comprobante like 'NC%'),0)::text producto_nc,coalesce(sum(l.haber-l.debe) filter(where p.codigo='4.1.3' and (f.tipo_comprobante like 'NC%' or f.tipo_comprobante like 'ND%')),0)::text envio_nc from facturas f join asiento_lineas l on l.asiento_id=f.asiento_id join plan_cuentas p on p.id=l.cuenta_id where f.estado_emision='autorizada' group by mes`,
  );
  const logistica = await db.execute<{
    mes: string;
    ingreso: string;
    costo: string;
  }>(
    sql`with ingresos as (select to_char(fecha,'YYYY-MM') mes,sum(envio_cobrado_neto) ingreso from movimientos where tipo in ('venta','venta_consignacion') and estado<>'anulado' group by mes),costos as (select c.periodo_devengado mes,sum(c.neto) costo from comprobantes_proveedor c join rubros r on r.id=c.rubro_id join plan_cuentas p on p.id=r.cuenta_contable_id where p.codigo='5.1.6' and c.estado='confirmado' group by c.periodo_devengado) select coalesce(i.mes,c.mes) mes,coalesce(i.ingreso,0)::text ingreso,coalesce(c.costo,0)::text costo from ingresos i full join costos c on c.mes=i.mes`,
  );
  const gastosReales = await db.execute<{ mes: string; gasto: string }>(
    sql`select coalesce(a.periodo_devengado,to_char(a.fecha,'YYYY-MM')) mes,sum(l.debe-l.haber)::text gasto from asientos a join asiento_lineas l on l.asiento_id=a.id join plan_cuentas p on p.id=l.cuenta_id where p.tipo='rneg' and p.codigo not in ('5.1.1','5.3.1','5.3.3','5.1.6') group by mes`,
  );
  const reversasCmv = await db.execute<{ mes: string; monto: string }>(
    sql`select to_char(a.fecha,'YYYY-MM') mes,sum(l.haber-l.debe)::text monto from asientos a join asiento_lineas l on l.asiento_id=a.id join plan_cuentas p on p.id=l.cuenta_id where p.codigo='5.1.1' and (a.origen='nota_credito' or exists(select 1 from facturas f where f.asiento_id=a.id and f.tipo_comprobante like 'NC%')) group by mes`,
  );
  const mesesSet = new Set<string>([
    ...logistica.map((l) => l.mes),
    ...gastosReales.map((g) => g.mes),
    ...reversasCmv.map((r) => r.mes),
    ...reales.map((r) => r.mes),
    ...extra.map((r) => r.mes),
    ...ventas.map((v) => v.mes),
    ...otros.map((o) => o.mes),
    ...desv.map((d) => d.mes).filter(Boolean),
    ...bajas.map((b) => b.mes).filter(Boolean),
  ]);
  if (mesesSet.size === 0) {
    mesesSet.add(new Date().toISOString().slice(0, 7));
  }
  const mesesOrdenados = [...mesesSet].sort();

  const vMap = new Map(ventas.map((v) => [v.mes, v]));
  const oMap = new Map(otros.map((o) => [o.mes, o]));
  const dMap = new Map(desv.map((d) => [d.mes, d]));
  const bMap = new Map(bajas.map((b) => [b.mes, b]));
  const cfMap = new Map(gastosReales.map((r) => [r.mes, Number(r.gasto)]));

  const meses: MesEERR[] = mesesOrdenados.map((m) => {
    const v = vMap.get(m);
    const o = oMap.get(m);
    const d = dMap.get(m);
    const b = bMap.get(m);
    return calcMes({
      mes: m,
      unidades: Number(v?.unidades ?? 0),
      ingresos:
        Number(v?.ingresos ?? 0) +
        Number(extra.find((e) => e.mes === m)?.producto_nc ?? 0),
      otrosIngresos: Number(extra.find((e) => e.mes === m)?.ingreso ?? 0),
      ingresosEnvios:
        Number(logistica.find((l) => l.mes === m)?.ingreso ?? 0) +
        Number(extra.find((e) => e.mes === m)?.envio_nc ?? 0),
      costoEnvios: Number(logistica.find((l) => l.mes === m)?.costo ?? 0),
      cmv:
        Number(v?.cmv ?? 0) -
        Number(reversasCmv.find((r) => r.mes === m)?.monto ?? 0),
      desvios: -(Number(d?.desvMp ?? 0) + Number(d?.desvFab ?? 0)),
      coBranding: Number(o?.cobrand ?? 0),
      salidasNoVenta: Number(o?.noVenta ?? 0),
      costosFijos: cfMap.get(m) ?? 0,
      perdidaInsumos: Number(b?.monto ?? 0),
    });
  });

  const mesActual =
    mes && mesesOrdenados.includes(mes)
      ? mes
      : mesesOrdenados[mesesOrdenados.length - 1];

  // ── Detalle del mes elegido ──
  const desdeIso = `${mesActual}-01`;
  const [y, mm] = mesActual.split("-").map(Number);
  const hastaIso = new Date(y, mm, 0).toISOString().slice(0, 10);

  const ventasProd = await db
    .select({
      producto: productos.nombre,
      productoId: productos.id,
      unidades: sql<number>`coalesce(sum(abs(${movimientoItems.cantidad})), 0)`,
      ingresos: sql<number>`coalesce(sum(${movimientoItems.ingresoNeto}), 0)`,
      cmv: sql<number>`coalesce(sum(${movimientoItems.costo}), 0)`,
    })
    .from(movimientoItems)
    .innerJoin(movimientos, eq(movimientoItems.movimientoId, movimientos.id))
    .innerJoin(productos, eq(movimientoItems.productoId, productos.id))
    .where(
      sql`${movimientos.tipo} in ('venta','venta_consignacion') and ${movimientos.fecha} between ${desdeIso} and ${hastaIso}`,
    )
    .groupBy(productos.id, productos.nombre);

  // Stock actual por producto.
  const stockRows = await db
    .select({
      productoId: stockLotes.productoId,
      u: sql<number>`coalesce(sum(${stockLotes.unidadesEnDeposito}), 0)`,
    })
    .from(stockLotes)
    .groupBy(stockLotes.productoId);
  const stockMap = new Map(stockRows.map((s) => [s.productoId, Number(s.u)]));

  const todosProd = await db
    .select({ id: productos.id, nombre: productos.nombre })
    .from(productos)
    .where(eq(productos.esInsumo, false));

  const vpMap = new Map(ventasProd.map((v) => [v.productoId, v]));
  const porProducto: FilaProducto[] = todosProd.map((p) => {
    const v = vpMap.get(p.id);
    const unidades = Number(v?.unidades ?? 0);
    const ingresos = Number(v?.ingresos ?? 0);
    const cmv = Number(v?.cmv ?? 0);
    const stock = stockMap.get(p.id) ?? 0;
    return {
      producto: p.nombre,
      unidades,
      ingresos,
      cmv,
      bruto: ingresos - cmv,
      margen: ingresos ? (ingresos - cmv) / ingresos : null,
      stock,
      mesesStock: unidades > 0 ? stock / unidades : null,
      pctConsumido: unidades + stock > 0 ? unidades / (unidades + stock) : null,
    };
  });

  // Desglose por tipo del mes.
  const porTipoRows = await db
    .select({
      tipo: movimientos.tipo,
      unidades: sql<number>`coalesce(sum(abs(${movimientoItems.cantidad})), 0)`,
      valorCosto: sql<number>`coalesce(sum(${movimientoItems.costo}), 0)`,
    })
    .from(movimientoItems)
    .innerJoin(movimientos, eq(movimientoItems.movimientoId, movimientos.id))
    .where(sql`${movimientos.fecha} between ${desdeIso} and ${hastaIso}`)
    .groupBy(movimientos.tipo);

  const cfMes = await costosFijosDelMes(mesActual);

  return {
    meses,
    mesActual,
    porProducto,
    porTipo: porTipoRows.map((t) => ({
      tipo: t.tipo,
      unidades: Number(t.unidades),
      valorCosto: Number(t.valorCosto),
    })),
    presupuesto: cfMes.total,
    sinRespaldoFiscal: Number(
      reales.find((r) => r.mes === mesActual)?.sin_respaldo ?? 0,
    ),
    otrosIngresos: Number(extra.find((r) => r.mes === mesActual)?.ingreso ?? 0),
    costosFijosPorCategoria: [...cfMes.porCategoria.entries()].map(
      ([categoria, monto]) => ({ categoria, monto }),
    ),
  };
}
