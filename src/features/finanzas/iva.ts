import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
export async function libroIva(mes: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes))
    throw new Error("Período inválido.");
  const ventas = await db.execute<{
    fecha: string;
    tercero: string;
    documento: string;
    comprobante: string;
    neto: string;
    iva: string;
    total: string;
  }>(
    sql`select coalesce(f.fecha_emision,f.created_at::date)::text fecha,c.razon_social tercero,coalesce(c.doc_numero,'') documento,f.tipo_comprobante||' '||lpad(f.punto_venta::text,5,'0')||'-'||lpad(f.numero::text,8,'0') comprobante,((case when f.tipo_comprobante like 'NC%' then -1 else 1 end)*f.importe_neto)::text neto,((case when f.tipo_comprobante like 'NC%' then -1 else 1 end)*f.importe_iva)::text iva,((case when f.tipo_comprobante like 'NC%' then -1 else 1 end)*f.importe_total)::text total from facturas f left join movimientos m on m.id=f.movimiento_id left join clientes c on c.id=coalesce(f.cliente_id,m.cliente_id) where to_char(coalesce(f.fecha_emision,f.created_at::date),'YYYY-MM')=${mes} and f.estado_emision='autorizada' order by fecha,comprobante`,
  );
  const compras = await db.execute<{
    fecha: string;
    tercero: string;
    documento: string;
    comprobante: string;
    neto: string;
    iva: string;
    total: string;
  }>(
    sql`select p.fecha_emision::text fecha,v.nombre tercero,v.cuit documento,p.tipo||' '||p.numero comprobante,p.neto::text,p.iva::text,p.total::text from comprobantes_proveedor p join proveedores v on v.id=p.proveedor_id where to_char(p.fecha_emision,'YYYY-MM')=${mes} and p.tipo='A' and not p.sin_respaldo_fiscal and p.estado='confirmado' order by fecha,comprobante`,
  );
  return {
    ventas,
    compras,
    debito: ventas.reduce((a, f) => a + Number(f.iva), 0),
    credito: compras.reduce((a, f) => a + Number(f.iva), 0),
  };
}
