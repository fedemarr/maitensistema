import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  asientos,
  asientoLineas,
  planCuentas,
  documentosTesoreria,
  movimientosTesoreria,
  tesoreriaImputaciones,
  comprobantesProveedor,
  clientes,
  proveedores,
  cuentasTesoreria,
  ccMovimientos,
} from "@/db/schema";
import { insertarAsiento, type Tx } from "@/features/finanzas/lib/posting";
import {
  calcularDocumento,
  dinero,
  etiquetaDocumento,
  type DocumentoInput,
  type MovimientoDineroInput,
} from "../schema";
export async function bloquear(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(72411910)`);
}
export async function saldoCuenta(tx: Tx, cuentaId: string, fecha?: string) {
  const [c] = await tx
    .select()
    .from(cuentasTesoreria)
    .where(eq(cuentasTesoreria.id, cuentaId));
  if (!c || !c.activa) throw new Error("Cuenta de tesorería inválida.");
  const [s] = await tx
    .select({
      saldo: sql<string>`coalesce(sum(${asientoLineas.debe}-${asientoLineas.haber}),0)`,
    })
    .from(asientoLineas)
    .innerJoin(asientos, eq(asientos.id, asientoLineas.asientoId))
    .where(
      and(
        eq(asientoLineas.cuentaId, c.cuentaContableId),
        fecha ? sql`${asientos.fecha}<=${fecha}` : undefined,
      ),
    );
  const [contable] = await tx
    .select()
    .from(planCuentas)
    .where(eq(planCuentas.id, c.cuentaContableId));
  return { ...c, saldo: Number(s.saldo), codigo: contable.codigo };
}
export async function asiento(
  tx: Tx,
  fecha: string,
  descripcion: string,
  actor: string | null,
  lineas: { cuentaId?: string; codigo?: string; debe: number; haber: number }[],
  periodo?: string,
) {
  const cuentas = await tx.select().from(planCuentas);
  const id = await insertarAsiento(tx, {
    fecha,
    descripcion,
    creadorId: actor,
    origen: "tesoreria",
    lineas: lineas.map((l) => {
      const c = cuentas.find((c) =>
        l.cuentaId ? c.id === l.cuentaId : c.codigo === l.codigo,
      );
      if (!c || !c.activo) throw new Error("Cuenta contable inválida.");
      if (l.debe < 0 || l.haber < 0 || !Number.isFinite(l.debe + l.haber))
        throw new Error("Importe contable inválido.");
      return { codigo: c.codigo, debe: l.debe, haber: l.haber };
    }),
  });
  if (!id) throw new Error("El asiento no puede estar vacío.");
  if (periodo)
    await tx
      .update(asientos)
      .set({ periodoDevengado: periodo })
      .where(eq(asientos.id, id));
  const afectadas = cuentas
    .filter((c) =>
      lineas.some((l) => l.cuentaId === c.id || l.codigo === c.codigo),
    )
    .map((c) => c.id);
  if (afectadas.length)
    await tx.execute(
      sql`update puntos_control p set estado='revisar' from cuentas_tesoreria c where c.id=p.cuenta_id and c.cuenta_contable_id in (${sql.join(
        afectadas.map((id) => sql`${id}::uuid`),
        sql`,`,
      )}) and p.fecha>=${fecha}`,
    );
  return id;
}
export async function revertir(
  tx: Tx,
  id: string,
  fecha: string,
  motivo: string,
  actor: string,
) {
  const [original] = await tx
    .select()
    .from(asientos)
    .where(eq(asientos.id, id));
  if (!original) throw new Error("Asiento no encontrado.");
  const lineas = await tx
    .select()
    .from(asientoLineas)
    .where(eq(asientoLineas.asientoId, id));
  const nuevo = await asiento(
    tx,
    fecha,
    `Anulación de ${original.descripcion} · ${motivo}`,
    actor,
    lineas.map((l) => ({
      cuentaId: l.cuentaId,
      debe: Number(l.haber),
      haber: Number(l.debe),
    })),
    fecha.slice(0, 7),
  );
  await tx
    .update(asientos)
    .set({ reversionDeId: id })
    .where(eq(asientos.id, nuevo));
  return nuevo;
}
export async function siguiente(tx: Tx, tipo: string) {
  const [r] = await tx
    .select({
      n: sql<number>`coalesce(max(${documentosTesoreria.numero}),0)::int+1`,
    })
    .from(documentosTesoreria)
    .where(eq(documentosTesoreria.tipo, tipo));
  return r.n;
}
export async function actualizarCobros(tx: Tx) {
  // Las imputaciones anuladas no cuentan. Las NC reducen el saldo sin tocar los recibos.
  await tx.execute(
    sql`update facturas f set cobrado=case when exists(select 1 from movimientos m where m.id=f.movimiento_id and m.medio_pago='efectivo' and m.origen<>'facturacion') then f.importe_total else coalesce((select sum(i.importe) from tesoreria_imputaciones i join documentos_tesoreria d on d.id=i.documento_id where d.estado='confirmado' and (i.factura_id=f.id or (i.movimiento_id=f.movimiento_id and f.tipo_comprobante in ('A','B','C')))),0) end where f.tipo_comprobante not like 'NC%'`,
  );
  await tx.execute(
    sql`update facturas f set estado_cobro=case when f.tipo_comprobante like 'NC%' or f.importe_total<=coalesce((select sum(n.importe_total) from facturas n where n.comprobante_asociado_id=f.id and n.tipo_comprobante like 'NC%'),0) then 'no_aplica' when exists(select 1 from movimientos m where m.id=f.movimiento_id and m.medio_pago='efectivo' and m.origen<>'facturacion') then 'cobrada' when f.cobrado>=f.importe_total-coalesce((select sum(n.importe_total) from facturas n where n.comprobante_asociado_id=f.id and n.tipo_comprobante like 'NC%'),0)-0.005 then case when exists(select 1 from tesoreria_imputaciones i join movimientos_tesoreria mt on mt.documento_id=i.documento_id join cuentas_tesoreria c on c.id=mt.cuenta_id join documentos_tesoreria d on d.id=i.documento_id where i.factura_id=f.id and d.estado='confirmado' and c.tipo='CAJA') and not exists(select 1 from tesoreria_imputaciones i join movimientos_tesoreria mt on mt.documento_id=i.documento_id join cuentas_tesoreria c on c.id=mt.cuenta_id join documentos_tesoreria d on d.id=i.documento_id where i.factura_id=f.id and d.estado='confirmado' and c.tipo<>'CAJA') then 'cobrada' when not exists(select 1 from tesoreria_imputaciones i join movimientos_tesoreria mt on mt.documento_id=i.documento_id join documentos_tesoreria d on d.id=i.documento_id join cuentas_tesoreria c on c.id=mt.cuenta_id where d.estado='confirmado' and (i.factura_id=f.id or i.movimiento_id=f.movimiento_id) and mt.extracto_linea_id is null and c.tipo<>'CAJA' and not mt.excluido) then 'conciliada' else 'cobrada' end when f.cobrado>0 then 'parcial' else 'pendiente' end`,
  );
  await tx.execute(
    sql`update comprobantes_proveedor p set pagado=coalesce((select sum(i.importe) from tesoreria_imputaciones i join documentos_tesoreria d on d.id=i.documento_id where d.estado='confirmado' and i.comprobante_proveedor_id=p.id),0)`,
  );
  await tx.execute(
    sql`update comprobantes_proveedor p set estado_pago=case when pagado>=total-0.005 then case when not exists(select 1 from tesoreria_imputaciones i join movimientos_tesoreria mt on mt.documento_id=i.documento_id join documentos_tesoreria d on d.id=i.documento_id join cuentas_tesoreria c on c.id=mt.cuenta_id where d.estado='confirmado' and i.comprobante_proveedor_id=p.id and mt.extracto_linea_id is null and c.tipo<>'CAJA' and not mt.excluido) then 'conciliada' else 'pagada' end when pagado>0 then 'parcial' else 'pendiente' end`,
  );
  await tx.execute(
    sql`update movimientos m set cobrado=coalesce((select sum(i.importe) from tesoreria_imputaciones i join documentos_tesoreria d on d.id=i.documento_id left join facturas f on f.id=i.factura_id where d.estado='confirmado' and (i.movimiento_id=m.id or f.movimiento_id=m.id)),0) where m.tipo in ('venta','venta_consignacion')`,
  );
  await tx.execute(
    sql`update movimientos m set estado_cobro=coalesce((select f.estado_cobro from facturas f where f.movimiento_id=m.id and f.tipo_comprobante in ('A','B','C') limit 1),case when medio_pago='efectivo' then 'cobrada' when cobrado>=coalesce((select sum(ingreso_neto) from movimiento_items mi where mi.movimiento_id=m.id),0) and cobrado>0 then 'cobrada' when cobrado>0 then 'parcial' else 'pendiente' end) where m.tipo in ('venta','venta_consignacion')`,
  );
}
export async function pendientes(tx: Tx = db as unknown as Tx) {
  const venta = await tx.execute<{
    id: string;
    clase: string;
    terceroId: string;
    nombre: string;
    numero: string;
    fecha: string;
    vence: string;
    total: string;
    cobrado: string;
    estado: string;
  }>(sql`
 select f.id,'factura' clase,coalesce(f.cliente_id,m.cliente_id) "terceroId",c.razon_social nombre,f.tipo_comprobante||' '||lpad(f.punto_venta::text,5,'0')||'-'||lpad(f.numero::text,8,'0') numero,coalesce(f.fecha_emision,f.created_at::date)::text fecha,coalesce(f.vence,coalesce(f.fecha_emision,f.created_at::date)+coalesce(c.plazo_dias,0))::text vence,
 (f.importe_total-coalesce((select sum(n.importe_total) from facturas n where n.comprobante_asociado_id=f.id and n.tipo_comprobante like 'NC%'),0))::text total,f.cobrado::text cobrado,f.estado_cobro estado
 from facturas f left join movimientos m on m.id=f.movimiento_id join clientes c on c.id=coalesce(f.cliente_id,m.cliente_id)
 where f.tipo_comprobante not like 'NC%' and f.estado_emision='autorizada' and f.estado_cobro not in ('cobrada','conciliada','no_aplica')
 union all
 select m.id,'movimiento',m.cliente_id,c.razon_social,'Venta sin comprobante',m.fecha::text,coalesce(m.vence,m.fecha+coalesce(c.plazo_dias,0))::text,
 coalesce((select sum(mi.ingreso_neto) from movimiento_items mi where mi.movimiento_id=m.id),0)::text,m.cobrado::text,m.estado_cobro from movimientos m join clientes c on c.id=m.cliente_id where m.estado_facturacion='sin_comprobante' and m.estado='vigente' and m.medio_pago<>'efectivo' and not exists(select 1 from facturas f where f.movimiento_id=m.id and f.tipo_comprobante in ('A','B','C')) order by vence`);
  const compra = await tx
    .select({
      id: comprobantesProveedor.id,
      terceroId: comprobantesProveedor.proveedorId,
      nombre: proveedores.nombre,
      numero: comprobantesProveedor.numero,
      fecha: comprobantesProveedor.fechaEmision,
      vence: comprobantesProveedor.vencimiento,
      total: comprobantesProveedor.total,
      cobrado: comprobantesProveedor.pagado,
      estado: comprobantesProveedor.estadoPago,
    })
    .from(comprobantesProveedor)
    .innerJoin(
      proveedores,
      eq(proveedores.id, comprobantesProveedor.proveedorId),
    )
    .where(
      and(
        eq(comprobantesProveedor.estado, "confirmado"),
        sql`${comprobantesProveedor.pagado}<${comprobantesProveedor.total}`,
      ),
    );
  return {
    ventas: venta
      .map((v) => ({
        ...v,
        pendiente: dinero(Number(v.total) - Number(v.cobrado)),
      }))
      .filter((v) => v.pendiente > 0),
    compras: compra.map((c) => ({
      ...c,
      clase: "proveedor",
      pendiente: dinero(Number(c.total) - Number(c.cobrado)),
    })),
  };
}
export async function crearDocumento(
  tx: Tx,
  data: DocumentoInput,
  actor: string,
) {
  await bloquear(tx);
  if (!data.medios.length && data.creditoUsado <= 0)
    throw new Error("Ingresá un medio de pago o un saldo a cuenta.");
  const esRecibo = data.tipo === "recibo",
    tercero = esRecibo
      ? await tx.query.clientes.findFirst({
          where: eq(clientes.id, data.terceroId),
        })
      : await tx.query.proveedores.findFirst({
          where: eq(proveedores.id, data.terceroId),
        });
  if (!tercero) throw new Error("El tercero no existe.");
  const ids = data.imputaciones.map((i) => i.id);
  if (new Set(ids).size !== ids.length)
    throw new Error("Comprobante repetido en las imputaciones.");
  const p = await pendientes(tx),
    disponibles = esRecibo ? p.ventas : p.compras;
  for (const i of data.imputaciones) {
    const f = disponibles.find(
      (f) =>
        f.id === i.id && f.terceroId === data.terceroId && f.clase === i.clase,
    );
    if (!f || i.importe > f.pendiente + 0.001)
      throw new Error(
        "La imputación supera el pendiente o corresponde a otro tercero.",
      );
  }
  // Crédito disponible de pagos a cuenta, sin cuentas de anticipos separadas.
  const [credito] = await tx
    .select({
      n: sql<string>`coalesce(sum(${documentosTesoreria.aCuenta}-${documentosTesoreria.creditoUsado}),0)`,
    })
    .from(documentosTesoreria)
    .where(
      and(
        esRecibo
          ? sql`${documentosTesoreria.tipo} in ('recibo','devolucion_cliente')`
          : eq(documentosTesoreria.tipo, data.tipo),
        eq(documentosTesoreria.terceroId, data.terceroId),
        eq(documentosTesoreria.estado, "confirmado"),
      ),
    );
  const [ncCredito] = await tx.execute<{ n: string }>(
    sql`select coalesce(sum(greatest(0,f.cobrado-f.importe_total+coalesce((select sum(n.importe_total) from facturas n where n.comprobante_asociado_id=f.id and n.tipo_comprobante like 'NC%'),0))),0)::text n from facturas f left join movimientos m on m.id=f.movimiento_id where coalesce(f.cliente_id,m.cliente_id)=${data.terceroId} and f.tipo_comprobante in ('A','B','C')`,
  );
  if (
    data.creditoUsado >
    Number(credito.n) + (esRecibo ? Number(ncCredito.n) : 0) + 0.001
  )
    throw new Error("No hay suficiente saldo a cuenta.");
  const total = dinero(data.medios.reduce((a, m) => a + m.importe, 0)),
    imputado = dinero(data.imputaciones.reduce((a, i) => a + i.importe, 0));
  const calculo = calcularDocumento(
    total,
    imputado,
    data.tipo,
    data.diferenciaTipo,
    data.creditoUsado,
  );
  const numero = await siguiente(tx, data.tipo),
    descripcion = `${etiquetaDocumento(data.tipo, numero)} · ${"razonSocial" in tercero ? tercero.razonSocial : tercero.nombre}`;
  const lineas: {
    cuentaId?: string;
    codigo?: string;
    debe: number;
    haber: number;
  }[] = [];
  const cuentas = await Promise.all(
    data.medios.map((m) => saldoCuenta(tx, m.cuentaId, data.fecha)),
  );
  for (let i = 0; i < data.medios.length; i++) {
    const m = data.medios[i],
      c = cuentas[i];
    if (
      !esRecibo &&
      c.tipo !== "TARJETA" &&
      c.saldo < m.importe &&
      !data.confirmarSaldo
    )
      throw new Error(
        `Saldo insuficiente en ${c.nombre}. Confirmá el aviso para continuar.`,
      );
    lineas.push({
      cuentaId: c.cuentaContableId,
      debe: esRecibo ? m.importe : 0,
      haber: esRecibo ? 0 : m.importe,
    });
  }
  const ajuste = calculo.ajuste;
  if (ajuste) {
    if (esRecibo) {
      const neto =
        data.diferenciaTipo === "comision" && data.comisionIva
          ? dinero(ajuste / 1.21)
          : ajuste;
      lineas.push({
        codigo: data.diferenciaTipo === "comision" ? "5.1.5" : "5.2.3",
        debe: neto,
        haber: 0,
      });
      if (ajuste > neto)
        lineas.push({ codigo: "1.1.7", debe: dinero(ajuste - neto), haber: 0 });
    } else lineas.push({ codigo: "4.2.1", debe: 0, haber: ajuste });
  }
  const cancela = dinero(total + ajuste);
  lineas.push({
    codigo: esRecibo ? "1.1.4" : "2.1.1",
    debe: esRecibo ? 0 : cancela,
    haber: esRecibo ? cancela : 0,
  });
  if (!total && !ajuste && data.creditoUsado > 0) {
    const codigo = esRecibo ? "1.1.4" : "2.1.1";
    lineas.push(
      { codigo, debe: data.creditoUsado, haber: 0 },
      { codigo, debe: 0, haber: data.creditoUsado },
    );
  }
  const asientoId = await asiento(tx, data.fecha, descripcion, actor, lineas);
  const [doc] = await tx
    .insert(documentosTesoreria)
    .values({
      tipo: data.tipo,
      numero,
      terceroId: data.terceroId,
      fecha: data.fecha,
      descripcion,
      total: String(total),
      imputado: String(calculo.aplicado),
      aCuenta: String(calculo.aCuenta),
      creditoUsado: String(data.creditoUsado),
      diferenciaTipo: data.diferenciaTipo,
      asientoId,
      creadoPor: actor,
    })
    .returning();
  let restante = calculo.aplicado;
  for (const i of data.imputaciones) {
    const importe = dinero(Math.min(restante, i.importe));
    if (importe <= 0) continue;
    await tx.insert(tesoreriaImputaciones).values({
      documentoId: doc.id,
      facturaId: i.clase === "factura" ? i.id : null,
      movimientoId: i.clase === "movimiento" ? i.id : null,
      comprobanteProveedorId: i.clase === "proveedor" ? i.id : null,
      importe: String(importe),
    });
    restante = dinero(restante - importe);
  }
  for (const m of data.medios)
    await tx.insert(movimientosTesoreria).values({
      cuentaId: m.cuentaId,
      documentoId: doc.id,
      fecha: data.fecha,
      importe: String(esRecibo ? m.importe : -m.importe),
      descripcion,
      referencia: m.referencia,
    });
  await tx.insert(ccMovimientos).values({
    entidadTipo: esRecibo ? "cliente" : "proveedor",
    entidadId: data.terceroId,
    fecha: data.fecha,
    concepto: descripcion,
    debe: String(esRecibo ? 0 : cancela),
    haber: String(esRecibo ? cancela : 0),
    origen: esRecibo ? "cobro" : "pago",
    creadoPor: actor,
  });
  await actualizarCobros(tx);
  return doc.id;
}
export async function crearDinero(
  tx: Tx,
  data: MovimientoDineroInput,
  actor: string,
) {
  await bloquear(tx);
  const origen = await saldoCuenta(tx, data.cuentaId, data.fecha),
    entrada = data.tipo === "otro_ingreso";
  if (
    !entrada &&
    origen.tipo !== "TARJETA" &&
    origen.saldo < data.importe &&
    !data.confirmarSaldo
  )
    throw new Error("Saldo insuficiente: confirmá el aviso para continuar.");
  const lineas: {
    cuentaId?: string;
    codigo?: string;
    debe: number;
    haber: number;
  }[] = [];
  let destino: Awaited<ReturnType<typeof saldoCuenta>> | null = null;
  if (data.tipo === "transferencia") {
    if (!data.destinoId || data.destinoId === data.cuentaId)
      throw new Error("Elegí una cuenta destino diferente.");
    destino = await saldoCuenta(tx, data.destinoId);
    const costo =
      origen.tipo === "INVERSIONES"
        ? (data.costoRescate ??
          Math.min(Math.max(origen.saldo, 0), data.importe))
        : data.importe;
    if (
      costo < 0 ||
      costo > data.importe ||
      (origen.tipo === "INVERSIONES" &&
        costo > Math.max(origen.saldo, 0) + 0.01)
    )
      throw new Error("Costo de rescate inválido.");
    lineas.push(
      { cuentaId: destino.cuentaContableId, debe: data.importe, haber: 0 },
      { cuentaId: origen.cuentaContableId, debe: 0, haber: costo },
    );
    if (costo < data.importe)
      lineas.push({
        codigo: "4.3.1",
        debe: 0,
        haber: dinero(data.importe - costo),
      });
  } else {
    if (
      !data.cuentaContableId ||
      data.cuentaContableId === origen.cuentaContableId
    )
      throw new Error("Elegí la cuenta de contrapartida.");
    lineas.push(
      {
        cuentaId: origen.cuentaContableId,
        debe: entrada ? data.importe : 0,
        haber: entrada ? 0 : data.importe,
      },
      {
        cuentaId: data.cuentaContableId,
        debe: entrada ? 0 : data.importe,
        haber: entrada ? data.importe : 0,
      },
    );
  }
  const numero = await siguiente(tx, data.tipo),
    asientoId = await asiento(tx, data.fecha, data.descripcion, actor, lineas);
  const [doc] = await tx
    .insert(documentosTesoreria)
    .values({
      tipo: data.tipo,
      numero,
      fecha: data.fecha,
      descripcion: data.descripcion,
      total: String(data.importe),
      asientoId,
      creadoPor: actor,
    })
    .returning();
  await tx.insert(movimientosTesoreria).values({
    cuentaId: origen.id,
    documentoId: doc.id,
    fecha: data.fecha,
    importe: String(
      entrada
        ? data.importe
        : -(origen.tipo === "INVERSIONES"
            ? (data.costoRescate ?? Math.min(origen.saldo, data.importe))
            : data.importe),
    ),
    descripcion: data.descripcion,
  });
  if (destino)
    await tx.insert(movimientosTesoreria).values({
      cuentaId: destino.id,
      documentoId: doc.id,
      fecha: data.fecha,
      importe: String(data.importe),
      descripcion: data.descripcion,
    });
  return doc.id;
}
