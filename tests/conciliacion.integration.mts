import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index"),
  s = await import("../src/db/schema"),
  { eq } = await import("drizzle-orm"),
  { leerExtracto } = await import("../src/features/tesoreria/lib/extracto"),
  { importarLineas, cruzar } =
    await import("../src/features/tesoreria/lib/conciliacion"),
  { actualizarCobros, crearDocumento } =
    await import("../src/features/tesoreria/lib/ledger"),
  { anularComo } = await import("../src/features/tesoreria/lib/anulacion");
const [actor] = await db
    .insert(s.perfiles)
    .values({ id: crypto.randomUUID(), nombre: "Banco test", rol: "admin" })
    .returning(),
  banco = await db.query.cuentasTesoreria.findFirst({
    where: eq(s.cuentasTesoreria.tipo, "BANCO"),
  });
assert.ok(banco);
const archivo = leerExtracto(
  readFileSync("tests/fixtures/bbva-demo.xls"),
  banco.id,
);
assert.equal(archivo.lineas.length, 25);
assert.equal(archivo.saldoFinal, 626278.89);
assert.equal(
  await db.transaction((tx) =>
    importarLineas(tx, banco.id, archivo.lineas, actor.id),
  ),
  25,
);
assert.equal(
  await db.transaction((tx) =>
    importarLineas(tx, banco.id, archivo.lineas, actor.id),
  ),
  0,
);
const cargos = [
  {
    ...archivo.lineas[0],
    fecha: "2026-12-10",
    codigo: "241",
    descripcion: "Comisión test",
    importe: -100,
    huella: crypto.randomUUID(),
  },
  {
    ...archivo.lineas[0],
    fecha: "2026-12-10",
    codigo: "236",
    descripcion: "IVA TASA GRA test",
    importe: -21,
    huella: crypto.randomUUID(),
  },
];
await db.transaction((tx) => importarLineas(tx, banco.id, cargos, actor.id));
const [linea] = await db
  .select()
  .from(s.extractoLineas)
  .where(eq(s.extractoLineas.huella, cargos[0].huella));
assert.ok(linea.movimientoId);
const mov = await db.query.movimientosTesoreria.findFirst({
  where: eq(s.movimientosTesoreria.id, linea.movimientoId),
});
assert.ok(mov);
const grupo = await db
  .select()
  .from(s.movimientosTesoreria)
  .where(eq(s.movimientosTesoreria.documentoId, mov.documentoId));
assert.equal(grupo.length, 2);
await assert.rejects(
  () =>
    db.transaction((tx) =>
      anularComo(
        tx,
        mov.documentoId,
        "Prueba anulación",
        "2026-12-10",
        actor.id,
      ),
    ),
  /cruzado/,
);
const [cli] = await db
    .insert(s.clientes)
    .values({ razonSocial: "Banco cliente", tipo: "particular" })
    .returning(),
  [f] = await db
    .insert(s.facturas)
    .values({
      clienteId: cli.id,
      puntoVenta: 3,
      tipoComprobante: "A",
      codigoComprobante: 1,
      numero: Math.floor(Math.random() * 1000000),
      fechaEmision: "2026-12-10",
      docTipo: 99,
      docNro: "0",
      importeNeto: "100",
      importeIva: "21",
      importeTotal: "121",
    })
    .returning();
const id = await db.transaction((tx) =>
  crearDocumento(
    tx,
    {
      tipo: "recibo",
      terceroId: cli.id,
      fecha: "2026-12-10",
      descripcion: "Banco",
      imputaciones: [{ id: f.id, clase: "factura", importe: 121 }],
      medios: [{ cuentaId: banco.id, importe: 121 }],
      diferenciaTipo: "abierta",
      creditoUsado: 0,
      comisionIva: false,
      confirmarSaldo: true,
    },
    actor.id,
  ),
);
const [m] = await db
    .select()
    .from(s.movimientosTesoreria)
    .where(eq(s.movimientosTesoreria.documentoId, id)),
  [e] = await db
    .insert(s.extractoLineas)
    .values({
      cuentaId: banco.id,
      fecha: "2026-12-10",
      descripcion: "Transferencia test",
      importe: "121",
      huella: crypto.randomUUID(),
      crudo: "[]",
    })
    .returning();
const antes = await db.select().from(s.asientos);
await db.transaction(async (tx) => {
  await cruzar(tx, m.id, e.id);
  await actualizarCobros(tx);
});
assert.equal((await db.select().from(s.asientos)).length, antes.length);
assert.equal(
  (await db.query.facturas.findFirst({ where: eq(s.facturas.id, f.id) }))
    ?.estadoCobro,
  "conciliada",
);
console.log(
  "OK: BBVA 25 líneas, duplicados, comisión + IVA en un asiento, cruce sin asiento y anulación cruzada rechazada.",
);
process.exit(0);
