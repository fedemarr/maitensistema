import { z } from "zod";
import { cuitValido, soloDigitos } from "@/features/clientes/schema";
const opc = z
  .string()
  .trim()
  .max(200)
  .nullish()
  .transform((v) => v || null);
export const proveedorInput = z.object({
  nombre: z.string().trim().min(1, "La razón social es obligatoria.").max(160),
  nombreFantasia: opc,
  cuit: z
    .string()
    .transform(soloDigitos)
    .refine(cuitValido, "El CUIT es obligatorio y debe ser válido."),
  condicionIva: z
    .enum(["responsable_inscripto", "monotributo", "exento"])
    .default("responsable_inscripto"),
  domicilio: opc,
  /** Adenda v1.13 (D-99): misma lista que Clientes y Seguimiento. */
  provincia: opc,
  localidad: opc,
  contactoNombre: opc,
  contactoRol: opc,
  email: z
    .union([z.email(), z.literal(""), z.null()])
    .optional()
    .transform((v) => v || null),
  mailPago: z
    .union([z.email(), z.literal(""), z.null()])
    .optional()
    .transform((v) => v || null),
  telefono: opc,
  rubroHabitualId: z
    .union([z.uuid(), z.literal(""), z.null()])
    .optional()
    .transform((v) => v || null),
  plazoDias: z.number().int().min(0).max(365).default(0),
  formaPago: z
    .enum(["transferencia", "efectivo", "mercado_pago"])
    .default("transferencia"),
  socia: opc,
  cbu: z
    .string()
    .trim()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => !v || /^\d{22}$/.test(v), "El CBU debe tener 22 dígitos."),
  alias: opc,
  banco: opc,
  titular: opc,
  notas: z
    .string()
    .max(2000)
    .nullish()
    .transform((v) => v || null),
});
export type ProveedorInput = z.input<typeof proveedorInput>;
