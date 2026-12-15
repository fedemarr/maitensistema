import { z } from "zod";

import {
  condicionIvaEnum,
  tipoClienteEnum,
  type TipoCliente,
} from "@/features/clientes/schema";

/* Seguimiento comercial (adenda v1.13). Importable desde cliente. */

export const ETAPAS = [
  "PROSPECTO",
  "CONTACTADO",
  "MUESTRA",
  "PRESENTACION",
  "PRIMERA_COMPRA",
  "PERDIDO",
] as const;
export type Etapa = (typeof ETAPAS)[number];
export const ETAPA: Record<Etapa, { nombre: string; desc: string }> = {
  PROSPECTO: { nombre: "Prospecto", desc: "Identificado, todavía no hablamos" },
  CONTACTADO: { nombre: "Contactado", desc: "Hubo un primer contacto" },
  MUESTRA: { nombre: "Muestra dejada", desc: "Le dejamos testers / muestras" },
  PRESENTACION: { nombre: "Presentación hecha", desc: "Vio la línea completa y los precios" },
  PRIMERA_COMPRA: { nombre: "Primera compra", desc: "Hizo su primera compra: es cliente" },
  PERDIDO: { nombre: "Perdido", desc: "No va a comprar (con motivo)" },
};
/** Etapas en las que se puede registrar un prospecto (D-95). */
export const ETAPAS_ALTA = ["PROSPECTO", "CONTACTADO", "MUESTRA", "PRESENTACION"] as const;
export const esActivo = (e: string) => e !== "PRIMERA_COMPRA" && e !== "PERDIDO";

export const TIPOS_ACCION = [
  "VISITA",
  "LLAMADA",
  "MENSAJE",
  "MUESTRA",
  "PRESENTACION",
  "SEGUIMIENTO",
  "CAMBIO_ETAPA",
] as const;
export type TipoAccion = (typeof TIPOS_ACCION)[number];
export const TIPO_ACCION_LABEL: Record<TipoAccion, string> = {
  VISITA: "Visita",
  LLAMADA: "Llamada",
  MENSAJE: "WhatsApp / mail",
  MUESTRA: "Muestra entregada",
  PRESENTACION: "Presentación",
  SEGUIMIENTO: "Seguimiento",
  CAMBIO_ETAPA: "Cambio de etapa",
};
/** Las que se eligen a mano (Cambio de etapa lo pone el sistema). */
export const TIPOS_ACCION_MANUAL = TIPOS_ACCION.filter((t) => t !== "CAMBIO_ETAPA");

export const CANALES = [
  "Instagram",
  "Tienda Nube",
  "Recomendación",
  "Visita / presentación",
  "Feria / evento",
  "Veterinaria amiga",
  "Otro",
] as const;

export const MOTIVOS_PERDIDA = [
  "Precio",
  "Ya trabaja con otra marca",
  "Sin interés",
  "No contesta",
  "Otro",
] as const;

/** Tipos de prospecto: los mismos de Clientes (el tipo viaja al convertir). */
export const TIPOS_PROSPECTO: readonly TipoCliente[] = [
  "veterinaria",
  "pet_shop",
  "distribuidor",
  "groomer",
  "marca_aliada",
  "prensa_influencer",
  "particular",
];

/** Colores fijos de etiqueta (D-101): nunca rojo ni ámbar. */
export const COLORES_ETIQUETA = ["#4A6741", "#3B6FA0", "#7A5BA8", "#9A978C", "#2A9D8F"];

const texto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida.");

export const proximaAccionInput = z.object({
  tipo: z.enum(TIPOS_ACCION_MANUAL as [TipoAccion, ...TipoAccion[]]),
  fecha,
  nota: texto(500),
});

export const prospectoInput = z.object({
  nombre: z.string().trim().min(1, "Falta el nombre.").max(160),
  tipo: z.enum(tipoClienteEnum),
  contacto: texto(120),
  telefono: texto(60),
  mail: z
    .string()
    .trim()
    .max(160)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Mail inválido.")
    .transform((v) => v || null)
    .nullable()
    .optional(),
  instagram: texto(80),
  direccion: texto(200),
  provincia: texto(60),
  localidad: texto(120),
  canal: texto(60),
  responsableId: z.uuid().nullable().optional(),
  notas: texto(2000),
  etiquetas: z.array(z.number().int().min(1).max(5)).max(2, "Hasta dos etiquetas.").default([]),
});
export type ProspectoInput = z.input<typeof prospectoInput>;

export const altaProspectoInput = prospectoInput.extend({
  etapa: z.enum(ETAPAS_ALTA),
  /** "Qué pasó hasta ahora": queda como acción hecha (D-95). */
  historia: texto(1000),
  proxima: proximaAccionInput,
  /** Ya vio el aviso de posible duplicado y quiere crearlo igual. */
  confirmaDuplicado: z.boolean().optional(),
});
export type AltaProspectoInput = z.input<typeof altaProspectoInput>;

export const cambioEtapaInput = z
  .object({
    prospectoId: z.uuid(),
    etapa: z.enum(["PROSPECTO", "CONTACTADO", "MUESTRA", "PRESENTACION", "PERDIDO"]),
    nota: texto(1000),
    motivo: z.enum(MOTIVOS_PERDIDA).optional(),
    proxima: proximaAccionInput.optional(),
  })
  .refine((d) => d.etapa !== "PERDIDO" || !!d.motivo, {
    message: "Elegí el motivo de la pérdida.",
  });
export type CambioEtapaInput = z.input<typeof cambioEtapaInput>;

export const accionInput = z.object({
  prospectoId: z.uuid(),
  tipo: z.enum(TIPOS_ACCION_MANUAL as [TipoAccion, ...TipoAccion[]]),
  fecha,
  nota: texto(1000),
  hecha: z.boolean().default(false),
});
export type AccionInput = z.input<typeof accionInput>;

export const hechaInput = z.object({
  accionId: z.uuid(),
  nota: texto(1000),
  proxima: proximaAccionInput.optional(),
});
export type HechaInput = z.input<typeof hechaInput>;

export const CAMINOS_CONVERSION = ["con_factura", "sin_factura", "vincular", "consignacion"] as const;
export type CaminoConversion = (typeof CAMINOS_CONVERSION)[number];
export const CAMINO_LABEL: Record<CaminoConversion, string> = {
  con_factura: "Cargar la venta ahora, con factura (abre Movimientos con el cliente precargado)",
  sin_factura: "Cargar la venta ahora, sin factura (no lleva comprobante)",
  vincular: "Ya está cargada la venta: vincular",
  consignacion: "Fue una consignación: abrir Consignaciones",
};

export const conversionInput = z
  .object({
    prospectoId: z.uuid(),
    camino: z.enum(CAMINOS_CONVERSION),
    /** Venta pendiente de facturar a vincular (camino "vincular"). */
    movimientoId: z.uuid().optional(),
    condicionIva: z.enum(condicionIvaEnum).default("consumidor_final"),
    docTipo: z.enum(["cuit", "dni", "sin_doc"]).default("sin_doc"),
    docNumero: texto(20),
    condicionPago: z.enum(["contado", "cta_cte"]).default("contado"),
    domCalle: texto(200),
    razonSocial: texto(160),
  })
  .refine((d) => d.camino !== "vincular" || !!d.movimientoId, {
    message: "Elegí la venta a vincular.",
  });
export type ConversionInput = z.input<typeof conversionInput>;

export const configSeguimientoInput = z.object({
  diasFrio: z.coerce.number().int().min(1).max(365),
  etiquetas: z
    .array(z.object({ id: z.number().int().min(1).max(5), nombre: z.string().trim().min(1).max(40) }))
    .length(5),
});
export type ConfigSeguimientoInput = z.input<typeof configSeguimientoInput>;

/* ── Tipos de las vistas ── */

export type Etiqueta = { id: number; color: string; nombre: string; orden: number };

export type AccionVista = {
  id: string;
  tipo: TipoAccion;
  fecha: string;
  nota: string | null;
  usuario: string | null;
  hecha: boolean;
};

export type MuestraVista = {
  movimientoId: string;
  fecha: string;
  tipo: "tester" | "presentacion";
  producto: string;
  unidades: number;
  costo: number;
};

export type ProspectoVista = {
  id: string;
  nombre: string;
  tipo: TipoCliente;
  contacto: string | null;
  telefono: string | null;
  mail: string | null;
  instagram: string | null;
  direccion: string | null;
  provincia: string | null;
  localidad: string | null;
  canal: string | null;
  responsableId: string | null;
  responsable: string | null;
  notas: string | null;
  etapa: Etapa;
  etiquetas: number[];
  perdidoMotivo: string | null;
  perdidoEn: string | null;
  fechaAlta: string;
  fechaPrimeraCompra: string | null;
  clienteId: string | null;
  clienteIncompleto: boolean;
  proxima: AccionVista | null;
  ultima: AccionVista | null;
  ultimoContacto: string | null;
  frio: boolean;
  muestrasU: number;
  muestrasCosto: number;
  acciones: AccionVista[];
  muestras: MuestraVista[];
  /** Si ya es cliente: ventas reales. */
  ventas: { movimientoId: string; fecha: string; detalle: string; neto: number }[];
};

/** "Datos incompletos" (§7, D-102): sin documento, o RI sin domicilio fiscal. */
export function datosIncompletos(c: {
  docTipo: string;
  docNumero: string | null;
  condicionIva: string;
  domCalle: string | null;
}): boolean {
  return (
    c.docTipo === "sin_doc" ||
    !c.docNumero ||
    (c.condicionIva === "responsable_inscripto" && !c.domCalle)
  );
}
