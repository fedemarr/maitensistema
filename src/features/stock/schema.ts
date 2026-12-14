import { z } from "zod";

export const fechaStock = z.iso.date();
export const hoyStock = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const configuracionInput = z
  .object({
    umbralAmarilloDias: z.number().int().min(1).max(3650),
    umbralRojoDias: z.number().int().min(0).max(3650),
    vencidoBloquea: z.boolean(),
    elaboracionOrigen: z.enum(["CIERRE_ORDEN", "FABRICA"]),
  })
  .refine(
    (v) => v.umbralRojoDias < v.umbralAmarilloDias,
    "El umbral urgente debe ser menor al amarillo.",
  );
export const conteoInput = z.object({
  fecha: fechaStock,
  tipo: z.enum([
    "DEPOSITO",
    "PRODUCTO",
    "LOTE",
    "BAJA_VENCIMIENTO",
    "APERTURA",
  ]),
  productoId: z.uuid().optional(),
  loteId: z.uuid().optional(),
  destinoBaja: z
    .enum(["desechado", "muestra_interna", "devuelto_fabrica"])
    .optional(),
  retirarConsignacion: z.boolean().default(false),
});
export type ConteoInput = z.input<typeof conteoInput>;
export const lineasInput = z
  .array(
    z.object({
      id: z.uuid(),
      contado: z.number().int().min(0).max(100000000).nullable(),
      motivoId: z.uuid().nullable(),
      nota: z.string().trim().max(2000),
    }),
  )
  .min(1);
export type LineasInput = z.infer<typeof lineasInput>;
export const ESTADO_LOTE = {
  vigente: "Vigente",
  proximo: "Próximo a vencer",
  urgente: "Urgente",
  vencido: "Vencido",
  pendiente: "Sin fecha",
};
export function diasRestantes(fecha: string | null, hoy = hoyStock()) {
  return fecha
    ? Math.round((Date.parse(fecha) - Date.parse(hoy)) / 86400000)
    : null;
}
export function estadoLote(
  fecha: string | null,
  amarillo = 90,
  rojo = 30,
  hoy = hoyStock(),
): keyof typeof ESTADO_LOTE {
  const d = diasRestantes(fecha, hoy);
  return d === null
    ? "pendiente"
    : d < 0
      ? "vencido"
      : d <= rojo
        ? "urgente"
        : d <= amarillo
          ? "proximo"
          : "vigente";
}
export function sumarMeses(fecha: string, meses: number) {
  const [y, m, d] = fecha.split("-").map(Number);
  const fin = new Date(Date.UTC(y, m - 1 + meses + 1, 0));
  return new Date(
    Date.UTC(
      fin.getUTCFullYear(),
      fin.getUTCMonth(),
      Math.min(d, fin.getUTCDate()),
    ),
  )
    .toISOString()
    .slice(0, 10);
}
