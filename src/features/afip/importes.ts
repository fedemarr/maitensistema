/**
 * Importes de un comprobante según su tipo (adenda v1.7 §3). Puro: lo usan el
 * formulario (cliente), la emisión, el PDF y el asiento — un cálculo, una fuente.
 *
 * - Cada ítem guarda neto y bruto; `ancla` dice cuál tipeó la persona (D-45).
 * - Factura B / C: el renglón va CON IVA (cantidad × bruto); el total es la suma
 *   de los renglones y el neto / IVA se DERIVAN del total (D-46) → sin centavos
 *   de arrastre.
 * - Factura A: el renglón va en neto; IVA 21 % discriminado sobre el subtotal.
 */

export const ALICUOTA_IVA = 0.21;
export const PRECIO_ANCLA = ["bruto", "neto"] as const;
export type PrecioAncla = (typeof PRECIO_ANCLA)[number];

export const round2 = (n: number) =>
  Math.round((n + Number.EPSILON) * 100) / 100;
export const netoDeBruto = (bruto: number) =>
  round2(bruto / (1 + ALICUOTA_IVA));
export const brutoDeNeto = (neto: number) => round2(neto * (1 + ALICUOTA_IVA));

export type ItemPrecio = {
  cantidad: number;
  precioNeto: number;
  precioBruto: number;
  ancla: PrecioAncla;
};

/** Subtotal CON IVA del renglón (Factura B / C). */
export function renglonBruto(it: ItemPrecio): number {
  const q = Math.abs(it.cantidad);
  return it.ancla === "bruto"
    ? round2(q * it.precioBruto)
    : round2(q * it.precioNeto * (1 + ALICUOTA_IVA));
}

/** Subtotal NETO del renglón (Factura A, Reportes, Finanzas). */
export function renglonNeto(it: ItemPrecio): number {
  const q = Math.abs(it.cantidad);
  return it.ancla === "bruto"
    ? round2((q * it.precioBruto) / (1 + ALICUOTA_IVA))
    : round2(q * it.precioNeto);
}

/** Precio unitario que se muestra en el renglón según el tipo. */
export const precioUnitario = (it: ItemPrecio, discriminaIva: boolean) =>
  discriminaIva ? it.precioNeto : it.precioBruto;

/** "A" discrimina IVA; "B" y "C" lo llevan incluido en el renglón. */
export const discriminaIva = (tipo: string) =>
  tipo.replace(/^(NC|ND)/, "") === "A";

export type Importes = { neto: number; iva: number; total: number };

export function importesComprobante(
  tipo: string,
  items: ItemPrecio[],
): Importes {
  if (discriminaIva(tipo)) {
    const neto = round2(items.reduce((a, it) => a + renglonNeto(it), 0));
    const iva = round2(neto * ALICUOTA_IVA);
    return { neto, iva, total: round2(neto + iva) };
  }
  const total = round2(items.reduce((a, it) => a + renglonBruto(it), 0));
  const neto = netoDeBruto(total);
  return { neto, iva: round2(total - neto), total };
}

/** Completa el par neto/bruto a partir del precio tipeado (el ancla manda). */
export function completarPrecio(p: {
  precioNeto?: number | null;
  precioBruto?: number | null;
  ancla?: PrecioAncla | null;
}) {
  if (p.ancla === "bruto" && p.precioBruto != null) {
    const bruto = round2(p.precioBruto);
    return {
      precioBruto: bruto,
      precioNeto: netoDeBruto(bruto),
      ancla: "bruto" as const,
    };
  }
  const neto = round2(p.precioNeto ?? 0);
  return {
    precioNeto: neto,
    precioBruto: brutoDeNeto(neto),
    ancla: "neto" as const,
  };
}

/** Condición de venta del comprobante (RG 1415), a partir del medio de pago (§4). */
export function condicionVenta(medioPago: string | null | undefined): string {
  switch (medioPago) {
    case "efectivo":
      return "Contado";
    case "transferencia":
      return "Transferencia bancaria";
    case "credito":
      return "Cuenta corriente";
    default:
      return "Otra";
  }
}

/**
 * Para los formularios: el campo que se tipea manda (adenda v1.7 §2) y el otro
 * se muestra derivado. Devuelve strings listos para los inputs.
 */
export function parPrecio(
  campo: PrecioAncla,
  v: string,
): { precio: string; bruto: string; ancla: PrecioAncla } {
  const n = Number(v);
  const vacio = v.trim() === "" || !Number.isFinite(n);
  if (campo === "bruto")
    return {
      bruto: v,
      precio: vacio ? "" : String(netoDeBruto(n)),
      ancla: "bruto",
    };
  return {
    precio: v,
    bruto: vacio ? "" : String(brutoDeNeto(n)),
    ancla: "neto",
  };
}
