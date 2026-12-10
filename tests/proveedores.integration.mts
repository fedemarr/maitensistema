import assert from "node:assert/strict";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { eq, sql } = await import("drizzle-orm");
const { crearComprobante } =
  await import("../src/features/tesoreria/lib/proveedor");
const { crearDocumento } = await import("../src/features/tesoreria/lib/ledger");
const { anularComo } = await import("../src/features/tesoreria/lib/anulacion");
const { estadoResultados } = await import("../src/features/finanzas/queries");
const { libroIva } = await import("../src/features/finanzas/iva");
const [actor] = await db
    .insert(s.perfiles)
    .values({ id: crypto.randomUUID(), nombre: "Prueba OP", rol: "admin" })
    .returning(),
  [p] = await db
    .insert(s.proveedores)
    .values({ nombre: "Proveedor prueba" })
    .returning(),
  r = await db.query.rubros.findFirst({
    where: eq(s.rubros.nombre, "Alquiler"),
  });
assert.ok(r);
const base = {
  proveedorId: p.id,
  rubroId: r.id,
  tipo: "A" as const,
  numero: crypto.randomUUID(),
  fechaEmision: "2026-12-10",
  vencimiento: "2026-12-15",
  periodoDevengado: "2026-11",
  importe: 100,
  alicuotaIva: 21 as const,
};
const id = await db.transaction((tx) => crearComprobante(tx, base, actor.id));
const c = await db.query.comprobantesProveedor.findFirst({
  where: eq(s.comprobantesProveedor.id, id),
});
assert.equal(c?.total, "121.00");
await assert.rejects(
  () => db.transaction((tx) => crearComprobante(tx, base, actor.id)),
  /ya está cargado/,
);
const banco = await db.query.cuentasTesoreria.findFirst({
  where: eq(s.cuentasTesoreria.tipo, "BANCO"),
});
assert.ok(banco);
const op = await db.transaction((tx) =>
  crearDocumento(
    tx,
    {
      tipo: "orden_pago",
      terceroId: p.id,
      fecha: "2026-12-10",
      descripcion: "Pago prueba",
      imputaciones: [{ id, clase: "proveedor", importe: 121 }],
      medios: [{ cuentaId: banco.id, importe: 121 }],
      diferenciaTipo: "abierta",
      comisionIva: false,
      creditoUsado: 0,
      confirmarSaldo: true,
    },
    actor.id,
  ),
);
assert.equal(
  (
    await db.query.comprobantesProveedor.findFirst({
      where: eq(s.comprobantesProveedor.id, id),
    })
  )?.estadoPago,
  "pagada",
);
await db.transaction((tx) =>
  anularComo(tx, op, "Error de importe", "2026-12-10", actor.id),
);
assert.equal(
  (
    await db.query.comprobantesProveedor.findFirst({
      where: eq(s.comprobantesProveedor.id, id),
    })
  )?.estadoPago,
  "pendiente",
);
const doc = await db.query.documentosTesoreria.findFirst({
  where: eq(s.documentosTesoreria.id, op),
});
assert.ok(doc?.asientoReversionId);
assert.equal(doc?.estado, "anulado");
const cId = await db.transaction((tx) =>
  crearComprobante(
    tx,
    { ...base, tipo: "C", numero: crypto.randomUUID() },
    actor.id,
  ),
);
assert.equal(
  (
    await db.query.comprobantesProveedor.findFirst({
      where: eq(s.comprobantesProveedor.id, cId),
    })
  )?.iva,
  "0.00",
);
const er = await estadoResultados("2026-11-01", "2026-11-30"),
  iva = await libroIva("2026-12");
assert.ok(er.gastos >= 200);
assert.ok(iva.compras.find((c) => c.comprobante.includes(base.numero)));
assert.ok(!iva.compras.find((c) => c.comprobante.startsWith("C")));
const balances = await db.execute(
  sql`select a.id from asientos a join asiento_lineas l on l.asiento_id=a.id group by a.id having abs(sum(l.debe)-sum(l.haber))>0.005`,
);
assert.equal(balances.length, 0);
console.log(
  "OK: proveedor A/C, duplicados, OP y contraasiento, deuda restaurada, devengado noviembre / IVA diciembre.",
);
process.exit(0);
