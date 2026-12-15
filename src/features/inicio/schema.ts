/* Inicio (adenda v1.14). Importable desde cliente. */

export type Urgencia = "VENCIDO" | "HOY" | "NORMAL";

/**
 * Contrato común de "pendientes para Inicio" (D-104): cada módulo arma sus
 * líneas con esta forma; Inicio solo las ordena y las muestra.
 */
export type LineaInicio = {
  /** Tipo de línea (estable): parte de la clave del tilde "visto". */
  tipo: string;
  /** Id del objeto (venta, consignación, acción, comprobante…) o "resumen". */
  clave: string;
  modulo: string;
  icono: string;
  titulo: string;
  detalle: string;
  responsableId: string | null;
  responsable: string | null;
  /** Fecha de referencia (vencimiento, plazo, acción) para ordenar. */
  fecha: string;
  urgencia: Urgencia;
  href: string;
  boton: string;
  /** Tildada hoy por el usuario conectado y sin cambios desde entonces. */
  visto?: boolean;
};

/** Firma del estado de la línea: si cambia, el tilde caduca (D-107). */
export const firmaLinea = (l: Pick<LineaInicio, "titulo" | "detalle" | "urgencia">) =>
  `${l.urgencia}|${l.titulo}|${l.detalle}`.slice(0, 500);

const ORDEN: Record<Urgencia, number> = { VENCIDO: 0, HOY: 1, NORMAL: 2 };

/** Vencidas → de hoy → el resto; dentro de cada grupo, por fecha. */
export function ordenarLineas(ls: LineaInicio[]): LineaInicio[] {
  return [...ls].sort(
    (a, b) =>
      ORDEN[a.urgencia] - ORDEN[b.urgencia] ||
      a.fecha.localeCompare(b.fecha) ||
      a.titulo.localeCompare(b.titulo, "es"),
  );
}

/** Urgencia por fecha: ya pasó → vencido; hoy → hoy; después → normal. */
export const urgenciaPorFecha = (fecha: string, hoy: string): Urgencia =>
  fecha < hoy ? "VENCIDO" : fecha === hoy ? "HOY" : "NORMAL";

/**
 * Quién resuelve las líneas que no tienen un responsable propio (§2): la
 * socia que lleva cada tarea. Se busca el perfil cuyo nombre empieza así.
 */
export const RESPONSABLE_TAREA = {
  facturacion: "Nati",
  tiendanube: "Nati",
  tesoreria: "Nati",
  clientes: "Nati",
  stock: "Gina",
} as const;

export type Tono = "ok" | "ambar" | "rojo";

export type Aviso = {
  id: string;
  titulo: string;
  href: string;
  tono: Tono;
  filas: { texto: string; dato: string; rojo?: boolean; punto?: "verde" | "amarillo" | "rojo" }[];
  /** Enlace secundario dentro de la tarjeta (p. ej. "planificar →"). */
  extra?: { texto: string; href: string; label: string };
  vacio: string;
};

export type Numero = {
  id: string;
  titulo: string;
  valor: number;
  href: string;
  detalle: { texto: string; tono?: "rojo" | "verde" }[];
};
