import assert from "node:assert/strict";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { eq, sql } = await import("drizzle-orm");
const { emitirComo } = await import("../src/features/facturacion/lib/emision");
const { itemEnvio, desgloseIngresos } =
  await import("../src/features/facturacion/envio");
const { importesPedido } = await import("../src/features/tiendanube/importes");
const { getReporte } = await import("../src/features/reportes/queries");
const { cancelarVentaTienda } =
  await import("../src/features/tiendanube/venta");
const { transaccion } = await import("../src/features/movimientos/lib/tx");
const { crearMovimientoEnTx } =
  await import("../src/features/movimientos/lib/crear");
for (const [subtotal, envio, total, discount] of [
  [29300, 9539, 38839, 0],
  [111400, 10969, 122369, 0],
  [29300, 8245.49, 37545.49, 0],
  [29300, 0, 29300, 0],
  [26400, 0, 26400, 0],
  [29300, 0, 26370, 2930],
]) {
  const r = importesPedido({
    subtotal: String(subtotal),
    total: String(total),
    discount: String(discount),
    shipping_cost_customer: String(envio),
    shipping_cost_owner: "22018",
    products: [{ price: String(subtotal), quantity: 1 }],
  });
  assert.equal(r.envio, envio);
  assert.equal(r.diferencia, 0);
  assert.equal(r.objetivos[0], subtotal - discount);
}
const [u] = await db
  .insert(s.perfiles)
  .values({ id: crypto.randomUUID(), nombre: "Prueba envío", rol: "admin" })
  .returning();
const [c] = await db
  .insert(s.clientes)
  .values({ razonSocial: "Cliente envíos", condicionIva: "consumidor_final" })
  .returning();
const [p] = await db
  .insert(s.productos)
  .values({ sku: crypto.randomUUID(), nombre: "Crema envío", ppp: "100" })
  .returning();
const [l] = await db
  .insert(s.lotes)
  .values({ nombre: crypto.randomUUID(), fechaVencimiento: "2090-01-01" })
  .returning();
await db
  .insert(s.stockLotes)
  .values({ productoId: p.id, loteId: l.id, unidadesEnDeposito: 100 });
let numero = 80000,
  solicitudes = 0;
const wsfe = {
    ultimo: async () => numero,
    solicitar: async (_p: number, _c: number, n: number) => {
      solicitudes++;
      numero = n;
      return {
        ok: true as const,
        numero: n,
        cae: "12345678901234",
        caeVencimiento: "2030-06-30",
      };
    },
    consultar: async () => null,
  },
  journal = { buscar: async () => undefined, guardar: async () => {} };
const prod = {
  tipoItem: "PRODUCTO" as const,
  productoId: p.id,
  descripcion: p.nombre,
  cantidad: 1,
  precioNeto: 24214.88,
  precioBruto: 29300,
  ancla: "bruto" as const,
};
const envio = itemEnvio({
  envioCobradoBruto: 9539,
  envioDescripcion: "Andreani",
});
const base = {
  solicitudId: crypto.randomUUID(),
  tipo: "factura" as const,
  clienteId: c.id,
  fecha: "2030-06-01",
  condicionVenta: "Cuenta corriente" as const,
  movimientoId: null,
  facturaRefId: null,
  items: [prod, envio],
  observaciones: "",
  motivo: "",
  alcance: "total" as const,
  vuelveStock: false,
};
const id = await emitirComo(base, u.id, wsfe, journal),
  f = (await db.query.facturas.findFirst({ where: eq(s.facturas.id, id) }))!;
assert.equal(Number(f.importeTotal), 38839);
assert.equal(Number(f.importeNeto), 32098.35);
assert.equal(Number(f.importeIva), 6740.65);
assert.equal(await emitirComo(base, u.id, wsfe, journal), id);
const m = (await db.query.movimientos.findFirst({
  where: eq(s.movimientos.id, f.movimientoId!),
}))!;
assert.equal(Number(m.envioCobradoBruto), 9539);
assert.equal(Number(m.envioCobradoNeto), 7883.47);
assert.equal(m.envioOrigen, "MANUAL");
assert.deepEqual(JSON.parse(f.ingresosJson!), {
  productos: 24214.88,
  envio: 7883.47,
  libre: 0,
});
const stock = async () =>
  Number(
    (await db.query.stockLotes.findFirst({
      where: eq(s.stockLotes.productoId, p.id),
    }))!.unidadesEnDeposito,
  );
assert.equal(await stock(), 99);
const ncb = await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    tipo: "nc",
    facturaRefId: id,
    alcance: "items",
    items: [envio],
    motivo: "Reintegro del envío",
  },
  u.id,
  wsfe,
  journal,
);
assert.equal(
  Number(
    (await db.query.facturas.findFirst({ where: eq(s.facturas.id, ncb) }))!
      .importeTotal,
  ),
  9539,
);
assert.equal(await stock(), 99);
const nct = await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    tipo: "nc",
    facturaRefId: id,
    alcance: "total",
    items: [prod],
    motivo: "Anulación",
    vuelveStock: true,
  },
  u.id,
  wsfe,
  journal,
);
const totalNc = (await db.query.facturas.findFirst({
  where: eq(s.facturas.id, nct),
}))!;
assert.equal(Number(totalNc.importeTotal), 29300);
assert.ok(
  !(JSON.parse(totalNc.itemsJson!) as { tipoItem: string }[]).some(
    (i) => i.tipoItem === "ENVIO",
  ),
);
assert.equal(await stock(), 100);
await assert.rejects(
  emitirComo(
    { ...base, solicitudId: crypto.randomUUID(), items: [prod, envio, envio] },
    u.id,
    wsfe,
    journal,
  ),
  /una línea/,
);
const [ri] = await db
  .insert(s.clientes)
  .values({
    razonSocial: "Veterinaria prueba",
    condicionIva: "responsable_inscripto",
    docTipo: "cuit",
    docNumero: "30718696905",
    domCalle: "Calle 123",
    domLocalidad: "CABA",
    domProvincia: "CABA",
  })
  .returning();
const envioA = itemEnvio({
  envioCobradoBruto: 12000,
  envioDescripcion: "Andreani",
});
const aId = await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    clienteId: ri.id,
    items: [{ ...prod, cantidad: 10 }, envioA],
  },
  u.id,
  wsfe,
  journal,
);
const fa = (await db.query.facturas.findFirst({
  where: eq(s.facturas.id, aId),
}))!;
assert.equal(JSON.parse(fa.ingresosJson!).envio, 9917.36);
assert.equal(await stock(), 90);
const ndId = await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    tipo: "nd",
    items: [envioA],
    facturaRefId: id,
    motivo: "Gasto trasladado (flete, envío)",
  },
  u.id,
  wsfe,
  journal,
);
assert.equal(
  JSON.parse(
    (await db.query.facturas.findFirst({ where: eq(s.facturas.id, ndId) }))!
      .ingresosJson!,
  ).envio,
  9917.36,
);
// Vinculada: preserva stock, actualiza envío, valida antes de hablar con ARCA.
const creada = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    {
      tipo: "venta",
      clienteId: c.id,
      fecha: base.fecha,
      medioPago: "tienda_nube",
      items: [
        {
          productoId: p.id,
          cantidad: 1,
          precioBruto: 29300,
          precioAncla: "bruto",
        },
      ],
      envioCobradoBruto: 9539,
    },
    u.id,
  ),
);
assert.ok(creada.ok);
if (!creada.ok) throw Error("Venta");
await db
  .update(s.movimientos)
  .set({ origen: "tiendanube", tiendanubeTotal: "38839" })
  .where(eq(s.movimientos.id, creada.id));
const antes = solicitudes;
await assert.rejects(
  emitirComo(
    {
      ...base,
      solicitudId: crypto.randomUUID(),
      movimientoId: creada.id,
      items: [prod],
    },
    u.id,
    wsfe,
    journal,
  ),
  /total no cierra/,
);
assert.equal(solicitudes, antes);
const vinculada = await emitirComo(
  { ...base, solicitudId: crypto.randomUUID(), movimientoId: creada.id },
  u.id,
  wsfe,
  journal,
);
assert.ok(vinculada);
assert.equal(await stock(), 89);
assert.equal(await cancelarVentaTienda(creada.id), false);
const [rubro] = await db
  .select()
  .from(s.rubros)
  .where(eq(s.rubros.nombre, "Fletes y envíos"));
assert.ok(rubro);
const [proveedor] = await db
  .insert(s.proveedores)
  .values({ nombre: "Transportista test" })
  .returning();
await db
  .insert(s.comprobantesProveedor)
  .values({
    proveedorId: proveedor.id,
    rubroId: rubro.id,
    tipo: "C",
    numero: "TEST-ENVIO",
    fechaEmision: base.fecha,
    vencimiento: base.fecha,
    periodoDevengado: "2030-06",
    neto: "3000",
    total: "3000",
  });
const reporte = await getReporte("2030-06"),
  mes = reporte.meses.find((m) => m.mes === "2030-06")!;
assert.equal(mes.ingresosEnvios, 27718.19);
assert.equal(mes.costoEnvios, 3000);
assert.equal(mes.resultadoEnvios, 24718.19);
assert.ok(
  reporte.porProducto.find((x) => x.producto === p.nombre)!.ingresos > 0,
);
const [balance] = await db.execute<{ n: number }>(
  sql`select count(*)::int n from (select asiento_id from asiento_lineas group by asiento_id having abs(sum(debe-haber))>.005) a`,
);
assert.equal(balance.n, 0);
assert.equal(
  desgloseIngresos([{ ...envio, tipoItem: "CONCEPTO_LIBRE" }], 7883.47).envio,
  0,
);
console.log(
  "OK: envío pagado/parcial/gratis/retiro, descuento, B y A, cuenta propia, NC envío + total, ND, duplicados, vinculación sin doble stock, bloqueo previo a ARCA y Logística sin duplicar costos.",
);
process.exit(0);
