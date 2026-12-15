import { z } from "zod";

/* Reportes y sugerencias (adenda v1.6). Importable desde cliente. */

export const TIPOS = ["bug", "mejora", "sugerencia", "consulta"] as const;
export type Tipo = (typeof TIPOS)[number];
export const TIPO_LABEL: Record<Tipo, string> = {
  bug: "Problema / Bug",
  mejora: "Mejora",
  sugerencia: "Sugerencia",
  consulta: "Consulta",
};

/** §3.1 */
export const MODULOS = [
  "seguimiento",
  "movimientos",
  "produccion",
  "stock",
  "consignaciones",
  "productos",
  "insumos",
  "precios",
  "clientes",
  "proveedores",
  "reportes",
  "finanzas",
  "tesoreria",
  "facturacion",
  "integraciones",
  "configuracion",
  "general",
] as const;
export type Modulo = (typeof MODULOS)[number];
export const MODULO_LABEL: Record<Modulo, string> = {
  seguimiento: "Seguimiento comercial",
  movimientos: "Movimientos",
  produccion: "Producción",
  stock: "Stock",
  consignaciones: "Consignaciones",
  productos: "Productos",
  insumos: "Insumos",
  precios: "Precios",
  clientes: "Clientes",
  proveedores: "Proveedores",
  reportes: "Reportes",
  finanzas: "Contabilidad",
  tesoreria: "Tesorería",
  facturacion: "Facturación (ARCA / mail)",
  integraciones: "Integraciones (Tienda Nube)",
  configuracion: "Configuración",
  general: "General",
};

/** Módulo sugerido según la pantalla desde donde se abre el formulario. */
export function moduloDesdeRuta(pathname: string): Modulo {
  const seg = pathname.split("/")[1] ?? "";
  if (seg === "config") {
    if (pathname.startsWith("/config/integraciones")) return "integraciones";
    if (pathname.startsWith("/config/reglas-conciliacion")) return "tesoreria";
    return "configuracion";
  }
  if (seg === "costos-fijos") return "finanzas";
  if (seg === "seguridad") return "configuracion";
  if (seg === "tiendanube") return "integraciones";
  return (MODULOS as readonly string[]).includes(seg) ? (seg as Modulo) : "general";
}

/** §3.3 */
export const PRIORIDADES = ["urgente", "normal", "cuando_se_pueda"] as const;
export type Prioridad = (typeof PRIORIDADES)[number];
export const PRIORIDAD_LABEL: Record<Prioridad, string> = {
  urgente: "Urgente",
  normal: "Normal",
  cuando_se_pueda: "Cuando se pueda",
};

/** §3.4 */
export const ESTADOS = [
  "nuevo",
  "en_analisis",
  "en_curso",
  "resuelto",
  "descartado",
] as const;
export type Estado = (typeof ESTADOS)[number];
export const ESTADO_LABEL: Record<Estado, string> = {
  nuevo: "Nuevo",
  en_analisis: "En análisis",
  en_curso: "En curso",
  resuelto: "Resuelto",
  descartado: "Descartado",
};
export const ESTADOS_ABIERTOS: Estado[] = ["nuevo", "en_analisis", "en_curso"];
export const esAbierto = (e: string) =>
  (ESTADOS_ABIERTOS as string[]).includes(e);

/* ── Adjuntos ──────────────────────────────────────────────── */

/** Bucket privado de adjuntos (creado en drizzle/0009_sugerencias.sql). */
export const BUCKET = "sugerencias";

export const MAX_ARCHIVO_BYTES = 10 * 1024 * 1024;
export const EXTENSIONES_PERMITIDAS = [
  "md",
  "txt",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "pdf",
  "csv",
  "html",
  "htm",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
] as const;
export const ACCEPT_ARCHIVOS = EXTENSIONES_PERMITIDAS.map((e) => `.${e}`).join(",");

export function extension(nombre: string): string {
  const i = nombre.lastIndexOf(".");
  return i >= 0 ? nombre.slice(i + 1).toLowerCase() : "";
}

/** Valida un archivo antes de subirlo. Devuelve el error o null. */
export function validarArchivo(a: { nombre: string; tamano: number }): string | null {
  if (!(EXTENSIONES_PERMITIDAS as readonly string[]).includes(extension(a.nombre))) {
    return `"${a.nombre}": tipo de archivo no permitido.`;
  }
  if (a.tamano > MAX_ARCHIVO_BYTES) return `"${a.nombre}" pesa más de 10 MB.`;
  if (a.tamano <= 0) return `"${a.nombre}" está vacío.`;
  return null;
}

export const archivoMeta = z.object({
  nombre: z.string().trim().min(1).max(200),
  tamano: z.number().int(),
  tipoMime: z.string().max(200).nullable(),
});
export type ArchivoMeta = z.infer<typeof archivoMeta>;

/* ── Inputs ────────────────────────────────────────────────── */

export const sugerenciaInput = z.object({
  tipo: z.enum(TIPOS, "Elegí el tipo."),
  modulo: z.enum(MODULOS, "Elegí el módulo."),
  prioridad: z.enum(PRIORIDADES),
  titulo: z.string().trim().min(3, "Poné un título (mín. 3 letras).").max(160),
  descripcion: z.string().trim().max(10000),
});
export type SugerenciaInput = z.infer<typeof sugerenciaInput>;

export const comentarioInput = z.object({
  texto: z.string().trim().min(1, "Escribí el comentario.").max(5000),
});

export const cambioEstadoInput = z.object({
  estado: z.enum(ESTADOS),
  prioridad: z.enum(PRIORIDADES),
  texto: z
    .string()
    .trim()
    .min(1, "Cambiar estado o prioridad pide un comentario (aunque sea una línea).")
    .max(5000),
});
export type CambioEstadoInput = z.infer<typeof cambioEstadoInput>;

export function fmtTamano(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
