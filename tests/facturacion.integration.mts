import assert from "node:assert/strict";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { eq } = await import("drizzle-orm");
const { emitirComo } = await import("../src/features/facturacion/lib/emision");
const [actor] = await db
  .insert(s.perfiles)
  .values({ id: crypto.randomUUID(), nombre: "Prueba fiscal", rol: "admin" })
  .returning();
const [cli] = await db
  .insert(s.clientes)
  .values({
    razonSocial: "Cliente fiscal prueba",
    tipo: "particular",
    condicionIva: "consumidor_final",
  })
  .returning();
const [p] = await db
  .insert(s.productos)
  .values({ sku: crypto.randomUUID(), nombre: "Producto test", ppp: "3" })
  .returning();
const [l] = await db
  .insert(s.lotes)
  .values({ nombre: crypto.randomUUID(), fecha: "2026-01-01" })
  .returning();
await db
  .insert(s.stockLotes)
  .values({ productoId: p.id, loteId: l.id, unidadesEnDeposito: 10 });
let numero = 10000 + Math.floor(Math.random() * 10000);
const wsfe = {
  ultimo: async () => numero,
  solicitar: async (_pv: number, _cb: number, n: number) => {
    numero = n;
    return {
      ok: true as const,
      numero: n,
      cae: "12345678901234",
      caeVencimiento: "2026-12-20",
    };
  },
  consultar: async () => null,
};
const journal = { buscar: async () => undefined, guardar: async () => {} };
const base = {
  solicitudId: crypto.randomUUID(),
  tipo: "factura" as const,
  clienteId: cli.id,
  fecha: "2026-12-10",
  condicionVenta: "Cuenta corriente" as const,
  movimientoId: null,
  facturaRefId: null,
  items: [
    {
      productoId: p.id,
      descripcion: p.nombre,
      cantidad: 2,
      precioNeto: 10,
      precioBruto: 12.1,
      ancla: "neto" as const,
    },
    {
      productoId: null,
      descripcion: "Flete",
      cantidad: 1,
      precioNeto: 5,
      precioBruto: 6.05,
      ancla: "neto" as const,
    },
  ],
  observaciones: "",
  motivo: "",
  alcance: "total" as const,
  vuelveStock: false,
};
const fId = await emitirComo(base, actor.id, wsfe, journal);
assert.equal(await emitirComo(base, actor.id, wsfe, journal), fId);
assert.equal(
  (
    await db.query.stockLotes.findFirst({
      where: eq(s.stockLotes.productoId, p.id),
    })
  )?.unidadesEnDeposito,
  8,
);
const parcial = {
  ...base,
  solicitudId: crypto.randomUUID(),
  tipo: "nc" as const,
  facturaRefId: fId,
  alcance: "items" as const,
  vuelveStock: true,
  motivo: "Devolución",
  items: [{ ...base.items[0], cantidad: 1 }],
};
await emitirComo(parcial, actor.id, wsfe, journal);
assert.equal(
  (
    await db.query.stockLotes.findFirst({
      where: eq(s.stockLotes.productoId, p.id),
    })
  )?.unidadesEnDeposito,
  9,
);
const ncTotal = {
  ...parcial,
  solicitudId: crypto.randomUUID(),
  alcance: "total" as const,
};
await emitirComo(ncTotal, actor.id, wsfe, journal);
assert.equal(
  (
    await db.query.stockLotes.findFirst({
      where: eq(s.stockLotes.productoId, p.id),
    })
  )?.unidadesEnDeposito,
  10,
);
const nd = await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    tipo: "nd",
    motivo: "Intereses por mora",
    items: [{ ...base.items[1], descripcion: "Intereses" }],
  },
  actor.id,
  wsfe,
  journal,
);
assert.equal(
  (await db.query.facturas.findFirst({ where: eq(s.facturas.id, nd) }))
    ?.tipoComprobante,
  "NDB",
);
const contado = await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    condicionVenta: "Contado",
    items: [base.items[1]],
  },
  actor.id,
  wsfe,
  journal,
);
assert.equal(
  (await db.query.facturas.findFirst({ where: eq(s.facturas.id, contado) }))
    ?.estadoCobro,
  "cobrada",
);
const { crearDocumento } = await import("../src/features/tesoreria/lib/ledger");
await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    tipo: "nc",
    facturaRefId: contado,
    items: [base.items[1]],
    motivo: "Bonificación total",
    alcance: "total",
  },
  actor.id,
  wsfe,
  journal,
);
const nueva = await emitirComo(
  { ...base, solicitudId: crypto.randomUUID(), items: [base.items[1]] },
  actor.id,
  wsfe,
  journal,
);
await db.transaction((tx) =>
  crearDocumento(
    tx,
    {
      tipo: "recibo",
      terceroId: cli.id,
      fecha: "2026-12-10",
      descripcion: "Aplicar NC",
      imputaciones: [{ id: nueva, clase: "factura", importe: 6.05 }],
      medios: [],
      diferenciaTipo: "abierta",
      creditoUsado: 6.05,
      comisionIva: false,
      confirmarSaldo: false,
    },
    actor.id,
  ),
);
assert.equal(
  (await db.query.facturas.findFirst({ where: eq(s.facturas.id, nueva) }))
    ?.cobrado,
  "6.05",
);
const memoria = new Map<string, { datos: string }>(),
  journalRec = {
    buscar: async (id: string) => memoria.get(id),
    guardar: async (id: string, datos: string) => {
      memoria.set(id, { datos });
    },
  };
let emisiones = 0;
const solicitud = {
  ...base,
  solicitudId: crypto.randomUUID(),
  items: [base.items[1]],
};
const recuperar = {
  ultimo: async () => ++numero,
  solicitar: async (_pv: number, _cb: number, n: number) => {
    numero = n;
    emisiones++;
    throw new Error("Respuesta perdida");
  },
  consultar: async () => ({
    cae: "12345678901234",
    caeVencimiento: "2026-12-20",
    docNro: "0",
    total: 6.05,
  }),
};
await assert.rejects(
  () => emitirComo(solicitud, actor.id, recuperar, journalRec),
  /Respuesta perdida/,
);
await emitirComo(solicitud, actor.id, recuperar, journalRec);
assert.equal(emisiones, 1);
const extraContado = await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    condicionVenta: "Contado",
    items: [base.items[1]],
  },
  actor.id,
  wsfe,
  journal,
);
await emitirComo(
  {
    ...base,
    solicitudId: crypto.randomUUID(),
    tipo: "nc",
    facturaRefId: extraContado,
    items: [base.items[1]],
    motivo: "Bonificación total",
    alcance: "total",
  },
  actor.id,
  wsfe,
  journal,
);
const caja = await db.query.cuentasTesoreria.findFirst({
  where: eq(s.cuentasTesoreria.tipo, "CAJA"),
});
assert.ok(caja);
const { devolverComo } =
  await import("../src/features/tesoreria/lib/devolucion");
const devolucion = {
  clienteId: cli.id,
  cuentaId: caja.id,
  fecha: "2026-12-10",
  importe: 6.05,
  descripcion: "Devolver NC",
};
await db.transaction((tx) => devolverComo(tx, devolucion, actor.id));
await assert.rejects(
  () => db.transaction((tx) => devolverComo(tx, devolucion, actor.id)),
  /supera/,
);
console.log(
  "OK: factura mixta, idempotencia, FIFO, NC por ítems + total sin doble devolución, ND y contado con recibo.",
);
process.exit(0);
