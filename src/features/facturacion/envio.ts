import {
  completarPrecio,
  renglonNeto,
  round2,
  type ItemPrecio,
} from "@/features/afip/importes";
export const TIPOS_ITEM = ["PRODUCTO", "ENVIO", "CONCEPTO_LIBRE"] as const;
export type TipoItem = (typeof TIPOS_ITEM)[number];
export const TRANSPORTISTAS = [
  "Andreani",
  "Correo Argentino",
  "Envío Nube",
  "Retiro/otro",
];
export function tipoDeItem(i: {
  tipoItem?: string;
  productoId?: string | null;
}): TipoItem {
  return (
    (i.tipoItem as TipoItem) ?? (i.productoId ? "PRODUCTO" : "CONCEPTO_LIBRE")
  );
}
export function itemEnvio(m: {
  envioCobradoBruto: string | number;
  envioDescripcion?: string | null;
}) {
  const precioBruto = Number(m.envioCobradoBruto);
  return {
    productoId: null,
    tipoItem: "ENVIO" as const,
    descripcion: m.envioDescripcion ? `Envío – ${m.envioDescripcion}` : "Envío",
    cantidad: 1,
    ...completarPrecio({ precioBruto, ancla: "bruto" }),
  };
}
export function validarItemsEnvio(
  items: { tipoItem?: string; productoId?: string | null; cantidad: number }[],
) {
  if (items.filter((i) => tipoDeItem(i) === "ENVIO").length > 1)
    throw Error("Solo se admite una línea de Envío por comprobante.");
  for (const i of items) {
    const t = tipoDeItem(i);
    if (
      (t === "PRODUCTO" && !i.productoId) ||
      (t !== "PRODUCTO" && i.productoId)
    )
      throw Error("El tipo de ítem no coincide con su producto.");
    if (t === "ENVIO" && i.cantidad !== 1)
      throw Error("La cantidad de Envío debe ser 1.");
  }
}
/** Residuo de redondeo al ingreso de productos: el asiento siempre balancea con ARCA. */
export function desgloseIngresos(
  items: (ItemPrecio & { tipoItem?: string; productoId?: string | null })[],
  neto: number,
) {
  let envio = round2(
    items
      .filter((i) => tipoDeItem(i) === "ENVIO")
      .reduce((a, i) => a + renglonNeto(i), 0),
  );
  let libre = round2(
    items
      .filter((i) => tipoDeItem(i) === "CONCEPTO_LIBRE")
      .reduce((a, i) => a + renglonNeto(i), 0),
  );
  const hayProductos = items.some((i) => tipoDeItem(i) === "PRODUCTO");
  if (!hayProductos) {
    if (libre) libre = round2(neto - envio);
    else if (items.some((i) => tipoDeItem(i) === "ENVIO")) envio = neto;
    else libre = neto;
  }
  return { productos: round2(neto - envio - libre), envio, libre };
}
export function validarTotalTienda(
  total: number,
  esperado: string | number | null | undefined,
) {
  if (
    esperado !== null &&
    esperado !== undefined &&
    Math.abs(round2(total - Number(esperado))) > 0.05
  )
    throw Error(
      `El total no cierra con Tienda Nube (diferencia $ ${round2(total - Number(esperado)).toFixed(2)}). Revisá productos, descuento y envío antes de facturar.`,
    );
}
export type Desglose = ReturnType<typeof desgloseIngresos>;
export function ingresosNota(
  original: Desglose,
  previas: Desglose[],
  neto: number,
  alcance: string,
  items: Parameters<typeof desgloseIngresos>[0],
): Desglose {
  const disponible = { ...original };
  for (const n of previas)
    for (const k of ["productos", "envio", "libre"] as const)
      disponible[k] = round2(disponible[k] - n[k]);
  if (alcance === "total") return disponible;
  if (alcance === "items") {
    const actual = desgloseIngresos(items, neto);
    for (const k of ["productos", "envio", "libre"] as const)
      if (actual[k] > disponible[k] + 0.02)
        throw Error(
          "La nota supera el ingreso pendiente de acreditar para ese tipo de ítem.",
        );
    return actual;
  }
  const total = disponible.productos + disponible.envio + disponible.libre;
  const envio = round2((neto * disponible.envio) / total),
    libre = round2((neto * disponible.libre) / total);
  return { productos: round2(neto - envio - libre), envio, libre };
}
