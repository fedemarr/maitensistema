import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { leerExtracto } from "../src/features/tesoreria/lib/extracto";
import {
  calcularDocumento,
  importesProveedor,
} from "../src/features/tesoreria/schema";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { crearDocumento } = await import("../src/features/tesoreria/lib/ledger");
const { eq, sql } = await import("drizzle-orm");
assert.deepEqual(importesProveedor("A", 100, 21), {
  neto: 100,
  iva: 21,
  total: 121,
});
assert.deepEqual(importesProveedor("C", 121, 21), {
  neto: 121,
  iva: 0,
  total: 121,
});
assert.deepEqual(calcularDocumento(90, 100, "recibo", "abierta"), {
  aplicado: 90,
  aCuenta: 0,
  ajuste: 0,
});
assert.deepEqual(calcularDocumento(90, 100, "recibo", "comision"), {
  aplicado: 100,
  aCuenta: 0,
  ajuste: 10,
});
assert.deepEqual(calcularDocumento(150, 100, "orden_pago", "abierta"), {
  aplicado: 100,
  aCuenta: 50,
  ajuste: 0,
});
const extracto = leerExtracto(
  readFileSync("tests/fixtures/bbva-demo.xls"),
  "cuenta-prueba",
);
assert.ok(extracto.lineas.length > 0);
assert.equal(
  new Set(extracto.lineas.map((l) => l.huella)).size,
  extracto.lineas.length,
);
console.log(
  "Extracto BBVA:",
  extracto.lineas.length,
  "líneas, saldo",
  extracto.saldoFinal,
);
const [actor] = await db
  .insert(s.perfiles)
  .values({ id: crypto.randomUUID(), nombre: "Pruebas", rol: "admin" })
  .returning();
const [cli] = await db
  .insert(s.clientes)
  .values({ razonSocial: "Cliente prueba", tipo: "particular" })
  .returning();
const [f] = await db
  .insert(s.facturas)
  .values({
    clienteId: cli.id,
    puntoVenta: 3,
    tipoComprobante: "A",
    codigoComprobante: 1,
    numero: Math.floor(Math.random() * 1000000),
    docTipo: 99,
    docNro: "0",
    importeNeto: "100",
    importeIva: "21",
    importeTotal: "121",
    fechaEmision: "2026-12-10",
    condicionVenta: "Cuenta corriente",
  })
  .returning();
const banco = await db.query.cuentasTesoreria.findFirst({
  where: eq(s.cuentasTesoreria.tipo, "BANCO"),
});
assert.ok(banco);
const base = {
  tipo: "recibo" as const,
  terceroId: cli.id,
  fecha: "2026-12-10",
  descripcion: "Prueba",
  imputaciones: [{ id: f.id, clase: "factura" as const, importe: 121 }],
  medios: [{ cuentaId: banco.id, importe: 50 }],
  diferenciaTipo: "abierta" as const,
  creditoUsado: 0,
  comisionIva: false,
  confirmarSaldo: true,
};
await db.transaction((tx) => crearDocumento(tx, base, actor.id));
let factura = await db.query.facturas.findFirst({
  where: eq(s.facturas.id, f.id),
});
assert.equal(factura?.cobrado, "50.00");
assert.equal(factura?.estadoCobro, "parcial");
await assert.rejects(
  () =>
    db.transaction((tx) =>
      crearDocumento(
        tx,
        {
          ...base,
          imputaciones: [{ id: f.id, clase: "factura", importe: 100 }],
        },
        actor.id,
      ),
    ),
  /supera/,
);
await db.transaction((tx) =>
  crearDocumento(
    tx,
    {
      ...base,
      imputaciones: [{ id: f.id, clase: "factura", importe: 71 }],
      medios: [{ cuentaId: banco.id, importe: 71 }],
    },
    actor.id,
  ),
);
factura = await db.query.facturas.findFirst({ where: eq(s.facturas.id, f.id) });
assert.equal(factura?.estadoCobro, "cobrada");
assert.equal(factura?.cobrado, "121.00");
const balances = await db.execute(
  sql`select a.id,sum(l.debe)-sum(l.haber) delta from asientos a join asiento_lineas l on l.asiento_id=a.id group by a.id having abs(sum(l.debe)-sum(l.haber))>0.005`,
);
assert.equal(balances.length, 0);
console.log(
  "OK: IVA A/C, diferencias, extracto, recibo parcial/total, exceso rechazado, asientos balanceados.",
);
process.exit(0);
