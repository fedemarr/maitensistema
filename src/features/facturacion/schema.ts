import { z } from "zod";
export const itemFactura = z.object({
  tipoItem: z.enum(["PRODUCTO", "ENVIO", "CONCEPTO_LIBRE"]).optional(),
  productoId: z.uuid().nullable(),
  descripcion: z.string().trim().min(1).max(300),
  cantidad: z.number().finite().positive().max(1000000),
  precioNeto: z.number().finite().positive(),
  precioBruto: z.number().finite().positive(),
  ancla: z.enum(["neto", "bruto"]),
});
export const emitirInput = z.object({
  solicitudId: z.uuid(),
  tipo: z.enum(["factura", "nc", "nd"]),
  clienteId: z.uuid(),
  fecha: z.iso.date(),
  condicionVenta: z.enum([
    "Contado",
    "Transferencia bancaria",
    "Cuenta corriente",
    "Otra",
  ]),
  movimientoId: z.uuid().nullable(),
  facturaRefId: z.uuid().nullable(),
  items: z.array(itemFactura).min(1).max(100),
  observaciones: z.string().max(1000),
  motivo: z.string().max(300),
  alcance: z.enum(["total", "items", "importe"]).default("total"),
  vuelveStock: z.boolean().default(false),
});
export type EmitirInput = z.input<typeof emitirInput>;
export type ItemFactura = z.infer<typeof itemFactura>;

export const borradorInput = emitirInput.extend({
  clienteId: z.union([z.uuid(), z.literal("")]),
  items: z
    .array(
      itemFactura.extend({
        descripcion: z.string().max(300),
        precioNeto: z.number().finite().nonnegative(),
        precioBruto: z.number().finite().nonnegative(),
      }),
    )
    .max(100),
});
