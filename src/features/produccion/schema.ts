import { z } from "zod";

export const ESTADO_ORDEN = ["planificada", "cerrada", "anulada"] as const;
export type EstadoOrden = (typeof ESTADO_ORDEN)[number];

export const ESTADO_LABEL: Record<EstadoOrden, string> = {
  planificada: "Planificada",
  cerrada: "Cerrada",
  anulada: "Anulada",
};

export const planificarInput = z.object({
  productoId: z.uuid("Elegí el producto a fabricar."),
  loteId: z
    .union([z.uuid(), z.literal("")])
    .optional()
    .transform((v) => (v ? v : null)),
  nuevoLoteNombre: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => (v ? v : null)),
  cantidad: z.coerce.number().int("Entero.").positive("Mayor a 0."),
  fechaPrevista: z.string().min(1, "La fecha es obligatoria."),
});
export type PlanificarInput = z.infer<typeof planificarInput>;

export const cerrarOrdenInput = z.object({
  ordenId: z.uuid(),
  fechaElaboracion: z.iso.date().optional(),
  unidadesObtenidas: z.coerce.number().int("Entero.").positive("Mayor a 0."),
  fabricacionCobrada: z.coerce.number().min(0, "No puede ser negativo."),
  consumos: z
    .array(
      z.object({
        insumoId: z.uuid(),
        consumoReal: z.coerce.number().min(0, "No puede ser negativo."),
      }),
    )
    .min(1),
});
export type CerrarOrdenInput = z.infer<typeof cerrarOrdenInput>;

/** Nueva vigencia del precio de fabricación de un producto (Fábrica · tarifario). */
export const vigenciaPrecioFabInput = z.object({
  productoId: z.uuid("Elegí el producto."),
  precioUnitario: z.coerce.number().positive("Mayor a 0."),
  vigenteDesde: z.string().min(1, "La fecha es obligatoria."),
});
export type VigenciaPrecioFabInput = z.infer<typeof vigenciaPrecioFabInput>;

/** Nueva vigencia del mínimo de compra que exige la fábrica. */
export const vigenciaMinimoInput = z.object({
  monto: z.coerce.number().positive("Mayor a 0."),
  vigenteDesde: z.string().min(1, "La fecha es obligatoria."),
});
export type VigenciaMinimoInput = z.infer<typeof vigenciaMinimoInput>;
