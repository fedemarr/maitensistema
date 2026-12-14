import { z } from "zod";

import { COMPROBANTE_ALTA } from "@/features/afip/schema";

/* Adenda v1.12 — consignaciones por cliente, rendición en un gesto, plazo y remito. */

/** Estado de un cliente según el plazo más próximo de sus líneas abiertas (§2). */
export type EstadoCliente = "al_dia" | "rendir_pronto" | "para_rendir";
export const ESTADO_CLIENTE_LABEL: Record<EstadoCliente, string> = {
  al_dia: "Al día",
  rendir_pronto: "Rendir pronto",
  para_rendir: "Para rendir",
};

export function diasHasta(fecha: string, hoy: string): number {
  return Math.round(
    (Date.parse(`${fecha}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`)) /
      86_400_000,
  );
}

export function estadoCliente(
  plazoMasProximo: string,
  hoy: string,
  avisoDias: number,
): EstadoCliente {
  const d = diasHasta(plazoMasProximo, hoy);
  if (d < 0) return "para_rendir";
  if (d <= avisoDias) return "rendir_pronto";
  return "al_dia";
}

export const COBRO_RENDICION = ["despues", "efectivo", "transferencia"] as const;
export type CobroRendicion = (typeof COBRO_RENDICION)[number];
export const COBRO_RENDICION_LABEL: Record<CobroRendicion, string> = {
  despues: "Se cobra después",
  efectivo: "Cobró ahora en efectivo",
  transferencia: "Va a transferir",
};

export const rendicionInput = z
  .object({
    clienteId: z.uuid(),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida."),
    cobro: z.enum(COBRO_RENDICION),
    comprobante: z.enum(COMPROBANTE_ALTA),
    externa: z
      .object({
        tipoComprobante: z.enum(["A", "B", "C"]),
        puntoVenta: z.string().regex(/^\d{1,5}$/),
        numero: z.string().regex(/^\d{1,8}$/),
        fechaEmision: z.string().min(1),
        confirmaTipo: z.boolean().optional(),
        pdfPath: z.string().nullable().optional(),
      })
      .optional(),
    lineas: z
      .array(
        z.object({
          consignacionId: z.uuid(),
          vendido: z.coerce.number().int().min(0),
          devuelto: z.coerce.number().int().min(0),
          apto: z.boolean().default(true),
          /** Precio neto / u (D-86): se carga SIN IVA, el sistema calcula. */
          precioNeto: z.coerce.number().min(0).default(0),
        }),
      )
      .min(1, "No hay líneas para rendir."),
  })
  .superRefine((d, ctx) => {
    for (const l of d.lineas) {
      if (l.vendido > 0 && !(l.precioNeto > 0))
        ctx.addIssue({
          code: "custom",
          message: "Falta el precio en un renglón vendido.",
        });
    }
    if (d.comprobante === "externa" && !d.lineas.some((l) => l.vendido > 0))
      ctx.addIssue({ code: "custom", message: "No hay vendidos para facturar." });
  });
export type RendicionInput = z.input<typeof rendicionInput>;

export const configConsignacionInput = z.object({
  plazoDias: z.coerce.number().int().min(1).max(365),
  avisoDias: z.coerce.number().int().min(0).max(90),
  remitoTipo: z.enum(["X", "R"]),
  remitoLeyenda: z
    .string()
    .trim()
    .min(10)
    .max(400)
    .refine((v) => v.includes("{fecha}"), "La leyenda tiene que incluir {fecha}."),
});
export type ConfigConsignacionInput = z.input<typeof configConsignacionInput>;

/* ── Tipos de las vistas ── */

export type LineaConsignacion = {
  id: string;
  productoId: string;
  producto: string;
  loteId: string;
  lote: string;
  venceLote: string | null;
  estadoLote: "vigente" | "proximo" | "urgente" | "vencido" | "pendiente";
  fecha: string;
  remitoId: string | null;
  remito: string | null;
  entregadas: number;
  vendidas: number;
  devueltas: number;
  pendientes: number;
  rendirAntesDe: string;
  ppp: number;
  precioLista: number | null;
};

export type ClienteConsignacion = {
  clienteId: string;
  cliente: string;
  condicionIva: string | null;
  condicionPago: string | null;
  plazoDias: number | null;
  mail: string | null;
  productos: number;
  unidades: number;
  valorCosto: number;
  pctVendido: number | null;
  ultimaEntrega: string;
  plazoMasProximo: string;
  estado: EstadoCliente;
  lotesPorVencer: number;
  lineas: LineaConsignacion[];
};

export type EventoHistorial = {
  id: string;
  fecha: string;
  tipo: "Entrega" | "Rendición";
  clienteId: string;
  cliente: string;
  detalle: string;
  unidades: number;
  importe: number | null;
  documentos: { label: string; href?: string }[];
  quien: string | null;
  creado: string;
};
