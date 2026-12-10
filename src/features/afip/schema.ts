import { z } from "zod";

import { CONDICION_IVA_LABEL, type CondicionIva } from "@/features/clientes/schema";

export const TIPO_COMPROBANTE_LABEL: Record<string, string> = {
  A: "Factura A",
  B: "Factura B",
  C: "Factura C",
};

/** Comprobantes "originales" de una venta (no notas de crédito). C solo existe como externa. */
export const TIPOS_ORIGINALES = ["A", "B", "C"] as const;

/* ───────────── Estado de facturación por venta (adenda v1.5 §2) ───────────── */

export const ESTADOS_FACTURACION = ["pendiente", "sistema", "externa", "sin_comprobante"] as const;
export type EstadoFacturacion = (typeof ESTADOS_FACTURACION)[number];

export const ESTADO_FACTURACION_LABEL: Record<EstadoFacturacion, string> = {
  pendiente: "Pendiente de facturar",
  sistema: "Facturada (sistema)",
  externa: "Facturada afuera",
  sin_comprobante: "Sin comprobante",
};

/** Solo Venta y Venta desde consignación llevan estado (el resto: "—"). */
export const TIPOS_CON_FACTURACION = ["venta", "venta_consignacion"] as const;
export const llevaFacturacion = (tipo: string) =>
  (TIPOS_CON_FACTURACION as readonly string[]).includes(tipo);

/** Cómo nace la venta según el bloque "Comprobante" del formulario (§4). */
export const COMPROBANTE_ALTA = ["sistema", "externa", "sin_comprobante"] as const;
export type ComprobanteAlta = (typeof COMPROBANTE_ALTA)[number];
export const estadoInicial = (c: ComprobanteAlta): EstadoFacturacion =>
  c === "sistema" ? "pendiente" : c;

/**
 * Transiciones válidas desde la lista (tabla §2 + D-34):
 * - pendiente → sistema (botón Facturar), externa, sin_comprobante
 * - sin_comprobante → pendiente, externa
 * - externa → solo corregir número (no cambia de estado)
 * - sistema → nada (solo NC)
 */
export function transicionValida(de: EstadoFacturacion | null, a: EstadoFacturacion): boolean {
  if (de === "pendiente") return a === "sistema" || a === "externa" || a === "sin_comprobante";
  if (de === "sin_comprobante") return a === "pendiente" || a === "externa";
  return false;
}

/** Tipo de factura que corresponde según la condición IVA del cliente (A si es RI, B el resto). */
export const tipoFacturaEsperado = (condicionIva: string | null | undefined): "A" | "B" =>
  condicionIva === "responsable_inscripto" ? "A" : "B";

/** 3 → "00003"; 154 → "00000154". */
export const pad = (n: number | string, largo: number) => String(n).padStart(largo, "0");
export const numeroComprobante = (tipo: string, pv: number, nro: number) =>
  `${tipo} ${pad(pv, 5)}-${pad(nro, 8)}`;

/** Datos de una factura externa (§3.3). PV hasta 5 dígitos, número hasta 8. */
export const facturaExternaInput = z.object({
  tipoComprobante: z.enum(["A", "B", "C"]),
  puntoVenta: z
    .string()
    .trim()
    .regex(/^\d{1,5}$/, "Punto de venta: hasta 5 dígitos.")
    .transform(Number)
    .refine((n) => n > 0, "Punto de venta: tiene que ser mayor a 0."),
  numero: z
    .string()
    .trim()
    .regex(/^\d{1,8}$/, "Número: hasta 8 dígitos.")
    .transform(Number)
    .refine((n) => n > 0, "Número: tiene que ser mayor a 0."),
  fechaEmision: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha de emisión es obligatoria."),
  /** Marcó "Es correcto igual" ante un tipo distinto del esperado. */
  confirmaTipo: z.boolean().optional(),
});
export type FacturaExternaInput = z.input<typeof facturaExternaInput>;
export type FacturaExternaData = z.output<typeof facturaExternaInput>;

/** Aviso (no bloqueo) si el tipo no coincide con la condición IVA del cliente. */
export function avisoTipoExterna(tipo: string, condicionIva: string | null | undefined, cliente: string) {
  const esperado = tipoFacturaEsperado(condicionIva);
  if (tipo === esperado) return null;
  const cond = CONDICION_IVA_LABEL[(condicionIva ?? "consumidor_final") as CondicionIva] ?? "Consumidor final";
  return `${cliente} es ${cond} y cargaste Factura ${tipo} (corresponde ${esperado}).`;
}

/** Mensaje del bloqueo D-35 por punto de venta del sistema. */
export const ERROR_PV_SISTEMA = (pv: number) =>
  `El punto de venta ${pad(pv, 5)} es el del sistema: si esa factura existe la emitió el sistema y ya estaría acá. Revisá el número.`;

/* ───────────── PDF de la factura externa (bucket privado) ───────────── */

export const BUCKET_FACTURAS = "facturas-externas";
export const MAX_PDF = 10 * 1024 * 1024;
export function validarPdf(a: { nombre: string; tamano: number; tipoMime?: string | null }) {
  if (!/\.pdf$/i.test(a.nombre) && a.tipoMime !== "application/pdf") return "El comprobante tiene que ser un PDF.";
  if (a.tamano > MAX_PDF) return "El PDF no puede superar 10 MB.";
  return null;
}
