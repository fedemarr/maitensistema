import { importesComprobante, type ItemPrecio } from "@/features/afip/importes";
export function importesNc(
  tipo: string,
  alcance: string,
  items: ItemPrecio[],
  original: { importeNeto: string; importeTotal: string },
  notas: { importeNeto: string; importeTotal: string }[],
) {
  const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100,
    saldo = round(
      Number(original.importeTotal) -
        notas.reduce((a, n) => a + Number(n.importeTotal), 0),
    );
  if (saldo <= 0) throw new Error("La factura ya fue acreditada totalmente.");
  const neto = round(
      Number(original.importeNeto) -
        notas.reduce((a, n) => a + Number(n.importeNeto), 0),
    ),
    imp =
      alcance === "total"
        ? { neto, iva: round(saldo - neto), total: saldo }
        : importesComprobante(tipo, items);
  if (imp.total > saldo + 0.001)
    throw new Error("La nota supera el saldo acreditable.");
  return imp;
}
