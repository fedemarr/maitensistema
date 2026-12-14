import assert from "node:assert/strict";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { eq, sql } = await import("drizzle-orm");
const { iniciarConteo, guardarConteo, confirmarConteo } =
  await import("../src/features/stock/operaciones");
const { tomarFefo } = await import("../src/features/stock/fefo");
const { estadoLote, sumarMeses, hoyStock } =
  await import("../src/features/stock/schema");
const { consistenciaStock } = await import("../src/features/stock/queries");
const [migrada]=await db.execute<{pagado:string;estado_pago:string}>(sql`select pagado,estado_pago from comprobantes_proveedor where numero='MIG-TEST-FIFO'`);
assert.equal(Number(migrada.pagado),40000);assert.equal(migrada.estado_pago,'parcial');
const [anticipo]=await db.execute<{a_cuenta:string}>(sql`select d.a_cuenta from documentos_tesoreria d join proveedores p on p.id=d.tercero_id where p.nombre='TEST MIG ANTICIPO'`);assert.equal(Number(anticipo.a_cuenta),5000);
assert.equal(sumarMeses("2026-01-31", 1), "2026-02-28");
assert.equal(sumarMeses("2028-01-31", 1), "2028-02-29");
assert.equal(estadoLote("2026-12-13", 90, 30, "2026-12-13"), "urgente");
assert.equal(estadoLote("2026-12-12", 90, 30, "2026-12-13"), "vencido");
assert.equal(estadoLote(null), "pendiente");
const [u] = await db
  .insert(s.perfiles)
  .values({ id: crypto.randomUUID(), nombre: "Control Stock", rol: "admin" })
  .returning();
const [otro] = await db
  .insert(s.perfiles)
  .values({ id: crypto.randomUUID(), nombre: "Otro contador", rol: "ventas" })
  .returning();
const [p] = await db
  .insert(s.productos)
  .values({
    sku: "TEST-STOCK",
    nombre: "Producto stock",
    ppp: "100",
    vidaUtilMeses: 12,
  })
  .returning();
const [a, b, dead] = await db
  .insert(s.lotes)
  .values([
    { nombre: "TEST S A", fecha: "2025-01-01", fechaVencimiento: "2090-06-01" },
    { nombre: "TEST S B", fecha: "2026-01-01", fechaVencimiento: "2090-01-01" },
    { nombre: "TEST S vencido", fechaVencimiento: "2000-01-01" },
  ])
  .returning();
await db.insert(s.stockLotes).values([
  { productoId: p.id, loteId: a.id, unidadesEnDeposito: 10 },
  { productoId: p.id, loteId: b.id, unidadesEnDeposito: 20 },
  { productoId: p.id, loteId: dead.id, unidadesEnDeposito: 5 },
]);
const fefo = await db.transaction((tx) => tomarFefo(tx, p.id, 25));
assert.deepEqual(fefo.tomas, [
  { loteId: b.id, cantidad: 20 },
  { loteId: a.id, cantidad: 5 },
]);
await assert.rejects(
  db.transaction((tx) => tomarFefo(tx, p.id, 31)),
  /vencidos/,
);
await db.update(s.configuracionStock).set({ vencidoBloquea: false });
const permite = await db.transaction((tx) => tomarFefo(tx, p.id, 1));
assert.equal(permite.tomas[0].loteId, dead.id);
await db.update(s.configuracionStock).set({ vencidoBloquea: true });
const [motivo] = await db
  .select()
  .from(s.motivosAjuste)
  .where(eq(s.motivosAjuste.tratamiento, "FALTANTE_SOBRANTE"));
const id = await iniciarConteo(
  { tipo: "PRODUCTO", fecha: hoyStock(), productoId: p.id },
  u.id,
);
const ls = await db
  .select()
  .from(s.conteoLineas)
  .where(eq(s.conteoLineas.conteoId, id));
const inputs = ls.map((l) => ({
  id: l.id,
  contado: l.loteId === a.id ? 8 : l.loteId === b.id ? 23 : null,
  motivoId: motivo.id,
  nota: "Conteo real",
}));
await assert.rejects(guardarConteo(id, inputs, otro.id), /otro usuario/);
await guardarConteo(
  id,
  inputs.map((l) => ({ ...l, motivoId: null })),
  u.id,
);
await assert.rejects(confirmarConteo(id, u.id), /motivo/);
await guardarConteo(id, inputs, u.id);
const confirmado = await confirmarConteo(id, u.id);
assert.ok(confirmado.asientoId);
const [count] = await db
  .select()
  .from(s.conteosStock)
  .where(eq(s.conteosStock.id, id));
assert.equal(count.lotesContados, 2);
assert.equal(count.faltanteU, 2);
assert.equal(count.sobranteU, 3);
assert.equal(Number(count.impacto), 100);
await assert.rejects(confirmarConteo(id, u.id), /confirmado/);
const sin = await iniciarConteo(
  { tipo: "LOTE", fecha: hoyStock(), productoId: p.id, loteId: a.id },
  u.id,
);
const [linea] = await db
  .select()
  .from(s.conteoLineas)
  .where(eq(s.conteoLineas.conteoId, sin));
await guardarConteo(
  sin,
  [{ id: linea.id, contado: 8, motivoId: null, nota: "" }],
  u.id,
);
assert.equal((await confirmarConteo(sin, u.id)).asientoId, null);
const stale = await iniciarConteo(
  { tipo: "LOTE", fecha: hoyStock(), productoId: p.id, loteId: a.id },
  u.id,
);
const [sl] = await db
  .select()
  .from(s.conteoLineas)
  .where(eq(s.conteoLineas.conteoId, stale));
await guardarConteo(
  stale,
  [{ id: sl.id, contado: 6, motivoId: motivo.id, nota: "" }],
  u.id,
);
await db
  .update(s.stockLotes)
  .set({ unidadesEnDeposito: 9 })
  .where(
    sql`${s.stockLotes.productoId}=${p.id} and ${s.stockLotes.loteId}=${a.id}`,
  );
await assert.rejects(confirmarConteo(stale, u.id), /Cambió el stock/);
// Apertura registra la diferencia histórica sin agregar stock físico.
const apertura = await iniciarConteo(
  { tipo: "APERTURA", fecha: hoyStock(), productoId: p.id, loteId: b.id },
  u.id,
);
const [al] = await db
  .select()
  .from(s.conteoLineas)
  .where(eq(s.conteoLineas.conteoId, apertura));
await guardarConteo(
  apertura,
  [
    {
      id: al.id,
      contado: 23,
      motivoId: null,
      nota: "Saldo inicial verificado a la fecha de corte",
    },
  ],
  u.id,
);
await assert.rejects(confirmarConteo(apertura, u.id), /administración/);
await confirmarConteo(apertura, u.id, true);
const cons = (await consistenciaStock()).find(
  (l) => l.productoId === p.id && l.loteId === b.id,
)!;
assert.equal(cons.diferencia, 0);
assert.equal(cons.materializado, 23);
const [cliente] = await db
  .insert(s.clientes)
  .values({ razonSocial: "Cliente stock" })
  .returning();
await db
  .insert(s.consignaciones)
  .values({
    fecha: hoyStock(),
    rendirAntesDe: hoyStock(),
    clienteId: cliente.id,
    productoId: p.id,
    loteId: dead.id,
    entregadas: 4,
  });
const baja = await iniciarConteo(
  {
    tipo: "BAJA_VENCIMIENTO",
    fecha: hoyStock(),
    productoId: p.id,
    loteId: dead.id,
    destinoBaja: "desechado",
    retirarConsignacion: true,
  },
  u.id,
);
await confirmarConteo(baja, u.id, true);
const [bc] = await db
  .select()
  .from(s.conteosStock)
  .where(eq(s.conteosStock.id, baja));
assert.equal(bc.faltanteU, 9);
assert.equal(Number(bc.impacto), -900);
const [cs] = await db
  .select()
  .from(s.consignaciones)
  .where(eq(s.consignaciones.loteId, dead.id));
assert.equal(cs.devueltas, 4);
const [balance] = await db.execute<{ n: number }>(
  sql`select count(*)::int n from (select asiento_id from asiento_lineas group by asiento_id having abs(sum(debe-haber))>.005) a`,
);
assert.equal(balance.n, 0);
console.log(
  "OK: FEFO, vencidos, conteo parcial, permisos, motivo, PPP, saldo inicial sin duplicación, doble confirmación, conflicto de stock, baja con consignación y asientos balanceados.",
);
process.exit(0);
