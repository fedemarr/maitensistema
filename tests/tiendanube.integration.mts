import assert from "node:assert/strict";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { eq } = await import("drizzle-orm");
const { procesarPedido, controlarPedidos } =
  await import("../src/features/tiendanube/webhook");
const { alertasTN, pedidosTN } =
  await import("../src/features/tiendanube/queries");

/* ── Tienda Nube simulada ── */
type Pedido = {
  envio?: number;
  descuento?: number;
  total?: number;
  id: number;
  number: number;
  status: string;
  payment_status: string;
  skus: (string | null)[];
};
const tienda = new Map<number, Pedido>();
let falla = new Set<number>();
const hoy = new Date().toISOString();
globalThis.fetch = (async (url: string | URL) => {
  const u = String(url);
  const json = (b: unknown, status = 200) =>
    new Response(JSON.stringify(b), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const m = u.match(/\/orders\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    if (falla.has(id)) return new Response("caído", { status: 503 });
    const p = tienda.get(id);
    if (!p) return new Response("no", { status: 404 });
    return json({
      id: p.id,
      number: p.number,
      status: p.status,
      payment_status: p.payment_status,
      contact_name: "Comprador web",
      contact_email: null,
      contact_identification: null,
      gateway: null,
      created_at: hoy,
      subtotal: String(12100 * p.skus.length),
      total: String(
        p.total ?? 12100 * p.skus.length + (p.envio ?? 0) - (p.descuento ?? 0),
      ),
      shipping_cost_customer: String(p.envio ?? 0),
      shipping_cost_owner: "22018",
      shipping_option: "Andreani",
      shipping_pickup_type: "ship",
      discount: String(p.descuento ?? 0),
      products: p.skus.map((sku, i) => ({
        sku,
        name: `Producto ${i}`,
        quantity: 1,
        price: "12100",
        product_id: 1,
        variant_id: 1,
      })),
    });
  }
  if (u.includes("/orders?"))
    return json(
      [...tienda.values()].map((p) => ({
        id: p.id,
        number: p.number,
        created_at: hoy,
        payment_status: p.payment_status,
        status: p.status,
        total: "12100",
        contact_name: "Comprador web",
      })),
    );
  if (u.endsWith("/webhooks"))
    return json([
      {
        id: 1,
        event: "order/created",
        url: "https://x/api/tiendanube/webhook",
      },
      { id: 2, event: "order/paid", url: "https://x/api/tiendanube/webhook" },
    ]);
  return new Response("?", { status: 404 });
}) as typeof fetch;

/* ── Datos ── */
await db
  .insert(s.integraciones)
  .values({
    proveedor: "tiendanube",
    estado: "conectado",
    storeId: "1",
    accessToken: "t",
  })
  .onConflictDoUpdate({
    target: s.integraciones.proveedor,
    set: { estado: "conectado", storeId: "1", accessToken: "t" },
  });
const generico = await db.query.clientes.findFirst({
  where: eq(s.clientes.razonSocial, "Consumidor final (Tienda Nube)"),
});
if (!generico)
  await db.insert(s.clientes).values({
    razonSocial: "Consumidor final (Tienda Nube)",
    tipo: "particular",
    condicionIva: "consumidor_final",
  });
const sku = `TN-${crypto.randomUUID().slice(0, 6)}`;
const [p] = await db
  .insert(s.productos)
  .values({ sku, nombre: "Crema TN", ppp: "100" })
  .returning();
const [lote] = await db
  .insert(s.lotes)
  .values({ nombre: `TEST TN ${sku}`, fechaVencimiento: "2090-01-01" })
  .returning();
await db
  .insert(s.stockLotes)
  .values({ productoId: p.id, loteId: lote.id, unidadesEnDeposito: 20 });
const registro = async (id: number) =>
  db.query.pedidosTiendanube.findFirst({
    where: eq(s.pedidosTiendanube.orderId, String(id)),
  });
const avisosDe = async (id: number) =>
  JSON.parse((await registro(id))!.avisos) as string[];

/* 1. Pagado y mapeado → venta pendiente de facturar, sin avisos. */
tienda.set(9001, {
  id: 9001,
  number: 501,
  status: "open",
  payment_status: "paid",
  skus: [sku],
});
const r1 = await procesarPedido(9001, "webhook:order/created");
assert.ok(r1.ok && r1.resultado === "cargado" && r1.movimientoId);
const v1 = await db.query.movimientos.findFirst({
  where: eq(s.movimientos.id, r1.movimientoId!),
});
assert.equal(v1?.estadoFacturacion, "pendiente");
assert.equal((await registro(9001))?.numero, 501);
// Repetido (order/paid del mismo pedido): no duplica.
const r1b = await procesarPedido(9001, "webhook:order/paid");
assert.ok(r1b.ok && r1b.movimientoId === r1.movimientoId);
assert.equal((await registro(9001))?.intentos, 2);

/* 2. Pago pendiente → entra igual como venta, con aviso; al pagarse, el aviso se va. */
tienda.set(9002, {
  id: 9002,
  number: 502,
  status: "open",
  payment_status: "pending",
  skus: [sku],
});
const r2 = await procesarPedido(9002);
assert.ok(r2.ok && r2.resultado === "cargado_con_aviso" && r2.movimientoId);
assert.match((await avisosDe(9002))[0], /Pago pendiente/);
tienda.get(9002)!.payment_status = "paid";
const r2b = await procesarPedido(9002, "webhook:order/paid");
assert.ok(r2b.ok && r2b.resultado === "cargado");
assert.deepEqual(await avisosDe(9002), []);

/* 3. Una línea mapeada y otra no → venta con la mapeada + aviso de la otra. */
tienda.set(9003, {
  id: 9003,
  number: 503,
  status: "open",
  payment_status: "paid",
  skus: [sku, "COMBO-NUEVO"],
});
const r3 = await procesarPedido(9003);
assert.ok(r3.ok && r3.resultado === "cargado_con_aviso" && r3.movimientoId);
assert.ok((await avisosDe(9003)).some((a) => a.includes("COMBO-NUEVO")));

/* 4. Nada mapeado → no se descarta: queda "sin cargar" con el motivo; al cargar el SKU, reprocesar lo carga. */
const skuNuevo = `NUEVO-${crypto.randomUUID().slice(0, 6)}`;
tienda.set(9004, {
  id: 9004,
  number: 504,
  status: "open",
  payment_status: "paid",
  skus: [skuNuevo],
});
const r4 = await procesarPedido(9004);
assert.ok(r4.ok && r4.resultado === "sin_cargar" && !r4.movimientoId);
assert.ok((await avisosDe(9004))[0].includes(skuNuevo));
assert.ok((await alertasTN()).conProblema >= 2);
await db
  .update(s.productos)
  .set({ sku: skuNuevo })
  .where(eq(s.productos.id, p.id));
const r4b = await procesarPedido(9004, "manual");
assert.ok(r4b.ok && r4b.resultado === "cargado" && r4b.movimientoId);
await db.update(s.productos).set({ sku }).where(eq(s.productos.id, p.id));

/* 5. Cancelado pendiente: anula toda la venta y devuelve stock una sola vez. */
tienda.get(9001)!.status = "cancelled";
const r5 = await procesarPedido(9001, "webhook:order/cancelled");
assert.ok(r5.ok && r5.resultado === "cancelado");
assert.ok((await avisosDe(9001)).some((a) => a.includes("cancelado")));
const v5 = await db.query.movimientos.findFirst({
  where: eq(s.movimientos.id, r1.movimientoId!),
});
assert.equal(v5?.estado, "anulado");

/* 6. Tienda Nube caída → queda registrado el error (y el webhook responde 500 para reintento). */
tienda.set(9006, {
  id: 9006,
  number: 506,
  status: "open",
  payment_status: "paid",
  skus: [sku],
});
falla = new Set([9006]);
const r6 = await procesarPedido(9006);
assert.equal(r6.ok, false);
assert.equal((await registro(9006))?.resultado, "error");

/* 7. Control diario: recupera el que dio error y el que nunca llegó por webhook. */
falla = new Set();
tienda.set(9007, {
  id: 9007,
  number: 507,
  status: "open",
  payment_status: "paid",
  skus: [sku],
});
const c = await controlarPedidos(60, "control_diario");
assert.ok(c.nuevos >= 1 && c.errores === 0);
assert.equal((await registro(9006))?.resultado, "cargado");
assert.equal((await registro(9007))?.resultado, "cargado");
assert.equal((await registro(9007))?.ultimoOrigen, "control_diario");
assert.deepEqual(
  c.webhooks?.map((w) => w.evento),
  ["order/created", "order/paid"],
);
const lista = await pedidosTN();
assert.ok(
  [501, 502, 503, 504, 506, 507].every((n) =>
    lista.some((x) => x.numero === n),
  ),
);

tienda.set(9008, {
  id: 9008,
  number: 508,
  status: "open",
  payment_status: "paid",
  skus: [sku],
  envio: 9539,
});
const e1 = await procesarPedido(9008);
assert.ok(e1.ok && e1.movimientoId);
if (!e1.ok || !e1.movimientoId) throw Error("Envío");
const ev = await db.query.movimientos.findFirst({
  where: eq(s.movimientos.id, e1.movimientoId),
});
assert.equal(Number(ev?.envioCobradoBruto), 9539);
assert.equal(ev?.envioOrigen, "TIENDANUBE");
assert.ok((await registro(9008))?.pedidoJson);
const comprador = await db.query.clientes.findFirst({
  where: eq(s.clientes.id, ev!.clienteId!),
});
assert.equal(comprador?.razonSocial, "Comprador web");
const previoStock = (await db.query.stockLotes.findFirst({
  where: eq(s.stockLotes.productoId, p.id),
}))!.unidadesEnDeposito;
await procesarPedido(9008);
assert.equal(
  (await db.query.stockLotes.findFirst({
    where: eq(s.stockLotes.productoId, p.id),
  }))!.unidadesEnDeposito,
  previoStock,
);
tienda.get(9008)!.descuento = 1210;
await procesarPedido(9008);
const ei = await db.query.movimientoItems.findFirst({
  where: eq(s.movimientoItems.movimientoId, e1.movimientoId),
});
assert.equal(Number(ei?.precioBruto), 10890);
await db
  .update(s.movimientos)
  .set({ estadoFacturacion: "sistema" })
  .where(eq(s.movimientos.id, e1.movimientoId));
tienda.get(9008)!.status = "cancelled";
const ef = await procesarPedido(9008);
assert.ok(ef.ok && ef.resultado === "cargado_con_aviso");
assert.ok((await avisosDe(9008)).some((a) => a.includes("nota de crédito")));
tienda.set(9009, {
  id: 9009,
  number: 509,
  status: "open",
  payment_status: "paid",
  skus: [sku],
  envio: 1000,
  total: 1,
});
const mismatch = await procesarPedido(9009);
assert.ok(mismatch.ok && mismatch.resultado === "cargado_con_aviso");
assert.ok((await avisosDe(9009)).some((a) => a.includes("total no cierra")));
console.log(
  "OK: Tienda Nube — pagado, repetido sin duplicar, pago pendiente con aviso, línea sin mapear, pedido sin mapear registrado y reprocesado, cancelado, error de API y control diario.",
);
process.exit(0);
