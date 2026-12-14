import postgres from "postgres";
import { readFileSync, existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const db = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false });
try {
  if (!process.argv.includes("--apply"))
    throw Error("Usar --apply después del respaldo y del ensayo.");
  const path = readFileSync("backups/latest-pre-tesoreria.txt", "utf8");
  if (!existsSync(path)) throw Error("Falta el respaldo previo.");
  const backup = JSON.parse(gunzipSync(readFileSync(path)).toString());
  if (Date.now() - Date.parse(backup.createdAt) > 3600000)
    throw Error("El respaldo debe tener menos de una hora.");
  await db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(72411910)`;
    const [p] =
      await tx`select id from proveedores where nombre='Droguería del Sur (test cc)' for update`;
    if (!p) {
      console.log("Proveedor de prueba ya eliminado.");
      return;
    }
    const compras =
      await tx`select id,total from compras_insumo where proveedor_id=${p.id}`;
    const cc =
      await tx`select id,debe,haber from cc_movimientos where entidad_tipo='proveedor' and entidad_id=${p.id}`;
    const comprobantes =
      await tx`select id,tipo,numero from comprobantes_proveedor where proveedor_id=${p.id}`;
    const docs =
      await tx`select id,descripcion from documentos_tesoreria where tercero_id=${p.id}`;
    if (
      compras.length !== 1 ||
      Number(compras[0].total) !== 50000 ||
      cc.length !== 2 ||
      cc.reduce((a, c) => a + Number(c.haber) - Number(c.debe), 0) !== 10000 ||
      comprobantes.some(
        (c) => c.tipo !== "SIN_COMPROBANTE" || !c.numero.startsWith("MIG-"),
      ) ||
      docs.some((d) => !d.descripcion.startsWith("Migración pago histórico · "))
    )
      throw Error(
        "Los datos ya no coinciden con la prueba autorizada; no se borró nada.",
      );
    const lineas = await tx`select * from compra_insumo_lineas where compra_id=${compras[0].id}`;
    for(const l of lineas){
      const [insumo]=await tx`select * from productos where id=${l.insumo_id} for update`;
      const [posteriores]=await tx`select (
        (select count(*) from orden_lineas ol join ordenes_produccion o on o.id=ol.orden_id where ol.insumo_id=${l.insumo_id} and ol.consumo_real is not null and o.estado='cerrada' and o.updated_at>(select created_at from compras_insumo where id=${compras[0].id}))+
        (select count(*) from bajas_insumo b where b.insumo_id=${l.insumo_id} and b.created_at>(select created_at from compras_insumo where id=${compras[0].id}))+
        (select count(*) from compra_insumo_lineas cl join compras_insumo c on c.id=cl.compra_id where cl.insumo_id=${l.insumo_id} and c.id<>${compras[0].id} and c.created_at>(select created_at from compras_insumo where id=${compras[0].id}))
      )::int n`;
      if(Number(posteriores.n)>0)throw Error("El insumo tuvo operaciones posteriores a la prueba; no se borró nada.");
      const stock=Number(insumo.stock_insumo)-Number(l.cantidad);
      const valor=Number(insumo.stock_insumo)*Number(insumo.ppp)-Number(l.costo_total);
      if(stock<0||valor<-.02||(stock===0&&Math.abs(valor)>.02))throw Error("La entrada de prueba no se puede revertir sin afectar existencias reales.");
      await tx`update productos set stock_insumo=${stock},ppp=${stock>0?Math.round(valor/stock*100)/100:insumo.ppp} where id=${l.insumo_id}`;
    }
    for (const d of docs) {
      const refs =
        await tx`select id from movimientos_tesoreria where documento_id=${d.id}`;
      if (refs.length)
        throw Error(
          "El documento tiene movimientos bancarios: no se borró nada.",
        );
      await tx`delete from tesoreria_imputaciones where documento_id=${d.id}`;
      await tx`delete from documentos_tesoreria where id=${d.id}`;
    }
    await tx`delete from comprobantes_proveedor where proveedor_id=${p.id}`;
    const ids = cc.map((c) => c.id);
    await tx`delete from asientos where compra_id=${compras[0].id} or cc_movimiento_id in ${tx(ids)} or descripcion=${"Apertura Tesorería · compra " + String(compras[0].id).slice(0, 8)}`;
    await tx`delete from cc_movimientos where entidad_tipo='proveedor' and entidad_id=${p.id}`;
    await tx`delete from compras_insumo where proveedor_id=${p.id}`;
    await tx`delete from proveedores where id=${p.id}`;
    await tx`insert into auditoria(accion,entidad,entidad_id,datos) values('borrar','proveedor-prueba',${p.id},${JSON.stringify({ motivo: "Reporte 2 del 12/12/2026: excepción explícita para datos de prueba", backup: path, compras: 1, movimientosCc: 2, comprobantes: comprobantes.length })})`;
    console.log(
      "Prueba eliminada con sus comprobantes, CC y asientos. Datos reales preservados.",
    );
  });
} finally {
  await db.end();
}
