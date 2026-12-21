import { round2 } from "@/features/afip/importes";
type Pedido = {
  subtotal: string;
  total: string;
  discount?: string | null;
  discount_coupon?: string | { value?: string } | null;
  discount_gateway?: string | null;
  shipping_cost_customer?: string | null;
  shipping_cost_owner?: string | null;
  shipping_option?: string | null;
  shipping_pickup_type?: string | null;
  products: { price: string; quantity: number }[];
};
export function importesPedido(o: Pedido) {
  const valor = (v: unknown) => {
    const n = Number(v ?? 0);
    if (!Number.isFinite(n) || n < 0)
      throw Error("Importe inválido en el pedido de Tienda Nube.");
    return round2(n);
  };
  const subtotal = valor(o.subtotal),
    total = valor(o.total);
  const descuento =
    o.discount != null
      ? valor(o.discount)
      : valor(
          typeof o.discount_coupon === "object"
            ? o.discount_coupon?.value
            : o.discount_coupon,
        ) + valor(o.discount_gateway);
  const envio =
    o.shipping_pickup_type === "pickup" ? 0 : valor(o.shipping_cost_customer);
  const base = o.products.reduce((a, l) => a + valor(l.price) * l.quantity, 0);
  const productos = round2(Math.max(0, subtotal - descuento));
  const objetivos = repartirImporte(
    productos,
    o.products.map((l) => valor(l.price) * l.quantity),
  );
  return {
    total,
    subtotal,
    descuento,
    envio,
    costoTienda:
      o.shipping_cost_owner == null ? null : valor(o.shipping_cost_owner),
    descripcion: o.shipping_option ?? null,
    factor: base ? productos / base : 1,
    objetivos,
    diferencia: round2(productos + envio - total),
  };
}
export function repartirImporte(total: number, pesos: number[]) {
  const cents = Math.round(total * 100),
    base = pesos.reduce((a, p) => a + p, 0);
  let usado = 0;
  return pesos.map((p, i) => {
    const n =
      i === pesos.length - 1
        ? cents - usado
        : Math.round(cents * (base ? p / base : 1 / pesos.length));
    usado += n;
    return n / 100;
  });
}
