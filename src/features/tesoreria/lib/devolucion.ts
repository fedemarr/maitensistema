import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/features/finanzas/lib/posting";
import { planCuentas, documentosTesoreria, ccMovimientos } from "@/db/schema";
import { bloquear, crearDinero } from "./ledger";
export async function devolverComo(
  tx: Tx,
  input: {
    clienteId: string;
    cuentaId: string;
    fecha: string;
    importe: number;
    descripcion: string;
  },
  actor: string,
) {
  await bloquear(tx);
  const d = z
    .object({
      clienteId: z.uuid(),
      cuentaId: z.uuid(),
      fecha: z.iso.date(),
      importe: z.number().finite().positive(),
      descripcion: z.string().trim().min(3).max(500),
    })
    .parse(input);
  const [credito] = await tx.execute<{ importe: string }>(
    sql`select (coalesce((select sum(a_cuenta-credito_usado) from documentos_tesoreria where tercero_id=${d.clienteId} and tipo in ('recibo','devolucion_cliente') and estado='confirmado'),0)+coalesce((select sum(greatest(0,f.cobrado-f.importe_total+coalesce((select sum(n.importe_total) from facturas n where n.comprobante_asociado_id=f.id and n.tipo_comprobante like 'NC%'),0))) from facturas f left join movimientos m on m.id=f.movimiento_id where coalesce(f.cliente_id,m.cliente_id)=${d.clienteId} and f.tipo_comprobante in ('A','B','C')),0))::text importe`,
  );
  if (d.importe > Number(credito.importe) + 0.001)
    throw new Error("La devolución supera el saldo a favor del cliente.");
  const cuenta = await tx.query.planCuentas.findFirst({
    where: eq(planCuentas.codigo, "1.1.4"),
  });
  if (!cuenta) throw new Error("Falta la cuenta Deudores.");
  const id = await crearDinero(
    tx,
    {
      tipo: "otro_egreso",
      cuentaId: d.cuentaId,
      cuentaContableId: cuenta.id,
      fecha: d.fecha,
      importe: d.importe,
      descripcion: d.descripcion,
      confirmarSaldo: true,
    },
    actor,
  );
  await tx
    .update(documentosTesoreria)
    .set({
      terceroId: d.clienteId,
      aCuenta: String(-d.importe),
      tipo: "devolucion_cliente",
      numero: await (
        await import("./ledger")
      ).siguiente(tx, "devolucion_cliente"),
    })
    .where(eq(documentosTesoreria.id, id));
  await tx.insert(ccMovimientos).values({
    entidadTipo: "cliente",
    entidadId: d.clienteId,
    fecha: d.fecha,
    concepto: `Devolución de saldo a favor · ${d.descripcion}`,
    debe: String(d.importe),
    haber: "0",
    origen: "ajuste",
    creadoPor: actor,
  });
  return id;
}
