import { z } from "zod";

/* Cliente — adenda v1.4. Importable desde cliente. */

export const tipoClienteEnum = [
  "particular",
  "veterinaria",
  "pet_shop",
  "distribuidor",
  "marca_aliada",
  "prensa_influencer",
  "groomer",
] as const;

export type TipoCliente = (typeof tipoClienteEnum)[number];

export const TIPO_LABEL: Record<TipoCliente, string> = {
  particular: "Particular",
  veterinaria: "Veterinaria",
  pet_shop: "Pet shop",
  distribuidor: "Distribuidor / mayorista",
  marca_aliada: "Marca aliada",
  prensa_influencer: "Prensa / influencer",
  groomer: "Groomer / peluquería",
};

/** Condición frente al IVA (AFIP/ARCA). Define Factura A (RI) vs B (resto). */
export const condicionIvaEnum = [
  "consumidor_final",
  "responsable_inscripto",
  "monotributo",
  "exento",
] as const;

export type CondicionIva = (typeof condicionIvaEnum)[number];

export const CONDICION_IVA_LABEL: Record<CondicionIva, string> = {
  responsable_inscripto: "Responsable Inscripto",
  monotributo: "Monotributista",
  exento: "Exento",
  consumidor_final: "Consumidor Final",
};

/** Pill de la tabla: "RI · Fact. A", "CF · Fact. B", "Monotributista · B". */
export const CONDICION_IVA_PILL: Record<CondicionIva, string> = {
  responsable_inscripto: "RI · Fact. A",
  consumidor_final: "CF · Fact. B",
  monotributo: "Monotributista · B",
  exento: "Exento · B",
};

export const docTipoEnum = ["cuit", "dni", "sin_doc"] as const;
export type DocTipo = (typeof docTipoEnum)[number];
export const DOC_TIPO_LABEL: Record<DocTipo, string> = {
  cuit: "CUIT",
  dni: "DNI",
  sin_doc: "Sin documento (consumidor final)",
};

export const condicionPagoEnum = ["contado", "cta_cte"] as const;
export type CondicionPago = (typeof condicionPagoEnum)[number];
export const CONDICION_PAGO_LABEL: Record<CondicionPago, string> = {
  contado: "Contado",
  cta_cte: "Cuenta corriente",
};

export const CANALES = [
  "Instagram",
  "Tienda Nube",
  "Recomendación",
  "Visita / presentación",
  "Feria / evento",
  "Veterinaria amiga",
  "Otro",
] as const;

export const SOCIAS = ["Gina", "Nati"] as const;

export const PROVINCIAS = [
  "CABA",
  "Buenos Aires",
  "Catamarca",
  "Chaco",
  "Chubut",
  "Córdoba",
  "Corrientes",
  "Entre Ríos",
  "Formosa",
  "Jujuy",
  "La Pampa",
  "La Rioja",
  "Mendoza",
  "Misiones",
  "Neuquén",
  "Río Negro",
  "Salta",
  "San Juan",
  "San Luis",
  "Santa Cruz",
  "Santa Fe",
  "Santiago del Estero",
  "Tierra del Fuego",
  "Tucumán",
] as const;

/* ── Helpers ───────────────────────────────────────────────── */

/** Nombre a mostrar en todo el sistema (D-26). */
export function nombreCliente(c: {
  nombreFantasia?: string | null;
  razonSocial: string;
}): string {
  return c.nombreFantasia?.trim() || c.razonSocial;
}

export const soloDigitos = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/** Dígito verificador de CUIT/CUIL (módulo 11). */
export function cuitValido(s: string | null | undefined): boolean {
  const d = soloDigitos(s);
  if (d.length !== 11) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(d[i]) * w[i];
  let dv = 11 - (sum % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) return false;
  return dv === Number(d[10]);
}

/** "20-28123456-1" / "28.152.038". */
export function fmtDoc(tipo: string, numero: string | null | undefined): string {
  const d = soloDigitos(numero);
  if (!d) return "";
  if (tipo === "cuit" && d.length === 11) return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}`;
  if (tipo === "dni") return Number(d).toLocaleString("es-AR");
  return d;
}

export function domicilioFiscal(c: {
  domCalle?: string | null;
  domLocalidad?: string | null;
  domProvincia?: string | null;
}): string {
  return [c.domCalle, c.domLocalidad, c.domProvincia].filter((x) => x?.trim()).join(", ");
}

/* ── Input ─────────────────────────────────────────────────── */

const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

const mail = z
  .string()
  .trim()
  .max(120)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => !v || z.email().safeParse(v).success, "Revisá el mail: no parece válido.");

export const clienteInput = z
  .object({
    razonSocial: z.string().trim().max(200),
    nombreFantasia: opcional(160),
    tipo: z.enum(tipoClienteEnum),
    activo: z.boolean().default(true),
    docTipo: z.enum(docTipoEnum),
    docNumero: opcional(20),
    condicionIva: z.enum(condicionIvaEnum),
    domCalle: opcional(200),
    domLocalidad: opcional(120),
    domProvincia: opcional(60),
    domCp: opcional(10),
    contactoNombre: opcional(120),
    contactoRol: opcional(80),
    telefono: opcional(40),
    mailContacto: mail,
    mailFacturacion: mail,
    direccionEntrega: opcional(300),
    condicionPago: z.enum(condicionPagoEnum),
    plazoDias: z.number().int().min(0).max(365).nullable().optional(),
    canal: opcional(60),
    sociaResponsable: opcional(60),
    notas: opcional(2000),
    /** Se manda en true cuando los datos vinieron de "Traer del padrón". */
    padronConsultado: z.boolean().optional(),
  })
  .transform((d) => ({
    ...d,
    docNumero: d.docTipo === "sin_doc" ? null : soloDigitos(d.docNumero) || null,
    plazoDias: d.condicionPago === "cta_cte" ? (d.plazoDias ?? null) : null,
  }))
  .superRefine((d, ctx) => {
    for (const msg of erroresFiscales(d)) ctx.addIssue({ code: "custom", message: msg });
  });

export type ClienteInput = z.input<typeof clienteInput>;
export type ClienteData = z.output<typeof clienteInput>;

/**
 * Validaciones que bloquean el guardado (§2.2). Las usa el formulario (en
 * vivo, debajo del bloque) y la Server Action (la barrera real).
 */
export function erroresFiscales(d: {
  razonSocial: string;
  docTipo: DocTipo;
  docNumero: string | null | undefined;
  condicionIva: CondicionIva;
  domCalle: string | null | undefined;
}): string[] {
  const errs: string[] = [];
  const nro = soloDigitos(d.docNumero);
  const ri = d.condicionIva === "responsable_inscripto";
  if (!d.razonSocial.trim()) errs.push("Falta la razón social.");
  if (d.docTipo === "cuit" && !nro) errs.push("Falta el CUIT.");
  else if (d.docTipo === "cuit" && !cuitValido(nro)) {
    errs.push("El CUIT no es válido: revisá el dígito verificador.");
  }
  if (d.docTipo === "dni" && !/^\d{7,8}$/.test(nro)) {
    errs.push("El DNI tiene que tener 7 u 8 números.");
  }
  if (ri && d.docTipo !== "cuit") {
    errs.push("Un Responsable Inscripto necesita CUIT (sin CUIT no se puede emitir Factura A).");
  }
  if (ri && !d.domCalle?.trim()) {
    errs.push("La Factura A lleva domicilio fiscal: completalo o traelo del padrón.");
  }
  if ((d.condicionIva === "monotributo" || d.condicionIva === "exento") && d.docTipo !== "cuit") {
    errs.push("Monotributista o Exento necesita CUIT.");
  }
  return errs;
}

/** Etiquetas legibles de cada campo, para el historial de cambios. */
export const CAMPO_LABEL: Record<string, string> = {
  razonSocial: "Razón social",
  nombreFantasia: "Nombre de fantasía",
  tipo: "Tipo",
  activo: "Estado",
  docTipo: "Tipo de documento",
  docNumero: "Número de documento",
  condicionIva: "Condición frente al IVA",
  domCalle: "Domicilio fiscal",
  domLocalidad: "Localidad",
  domProvincia: "Provincia",
  domCp: "Código postal",
  contactoNombre: "Persona de contacto",
  contactoRol: "Rol del contacto",
  telefono: "Teléfono / WhatsApp",
  mailContacto: "Mail de contacto",
  mailFacturacion: "Mail de facturación",
  direccionEntrega: "Dirección de entrega",
  condicionPago: "Condición de pago",
  plazoDias: "Plazo (días)",
  canal: "Canal",
  sociaResponsable: "Socia responsable",
  notas: "Notas",
  alta: "Alta del cliente",
};

/** Resultado de "Traer del padrón de ARCA". */
export type DatosPadron = {
  razonSocial: string;
  condicionIva: CondicionIva | null;
  domCalle: string | null;
  domLocalidad: string | null;
  domProvincia: string | null;
  domCp: string | null;
};
