import assert from "node:assert/strict";
process.env.DATABASE_URL =
  "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { and, eq, sql } = await import("drizzle-orm");
const { transaccion } = await import("../src/features/movimientos/lib/tx");
const { crearMovimientoEnTx } = await import("../src/features/movimientos/lib/crear");
const { rendirEnTx } = await import("../src/features/consignaciones/lib/rendicion");
const { numeroRemito } = await import("../src/features/consignaciones/lib/remito");
const { remitoCompleto, consignacionesPorCliente } = await import(
  "../src/features/consignaciones/queries"
);
const { pdfRemito } = await import("../src/features/consignaciones/lib/remito-pdf");
const { emitirComo } = await import("../src/features/facturacion/lib/emision");
const { hoyStock } = await import("../src/features/stock/schema");

const hoy = hoyStock();
const sumar = (iso: string, d: number) => {
  const x = new Date(`${iso}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
};

/* ── Datos ── */
const [actor] = await db
  .insert(s.perfiles)
  .values({ id: crypto.randomUUID(), nombre: "Prueba consig", rol: "admin" })
  .returning();
const [cli] = await db
  .insert(s.clientes)
  .values({
    razonSocial: "Pet shop consignación",
    tipo: "pet_shop",
    condicionIva: "consumidor_final",
    mailContacto: "petshop@example.com",
  })
  .returning();
const [p] = await db
  .insert(s.productos)
  .values({ sku: `CONS-${crypto.randomUUID().slice(0, 6)}`, nombre: "Crema consig", ppp: "100" })
  .returning();
const [lote] = await db
  .insert(s.lotes)
  .values({ nombre: `TEST C ${crypto.randomUUID().slice(0, 6)}`, fechaVencimiento: "2090-01-01" })
  .returning();
await db
  .insert(s.stockLotes)
  .values({ productoId: p.id, loteId: lote.id, unidadesEnDeposito: 50 });

const deposito = async () =>
  (
    await db.query.stockLotes.findFirst({
      where: and(eq(s.stockLotes.productoId, p.id), eq(s.stockLotes.loteId, lote.id)),
    })
  )?.unidadesEnDeposito;
const asientoDe = async (movimientoId: string) =>
  db.execute<{ codigo: string; debe: string; haber: string }>(sql`
    select pc.codigo, sum(al.debe)::text as debe, sum(al.haber)::text as haber
    from asientos a
    join asiento_lineas al on al.asiento_id = a.id
    join plan_cuentas pc on pc.id = al.cuenta_id
    where a.movimiento_id = ${movimientoId} and a.origen = 'movimiento'
    group by pc.codigo order by pc.codigo`);

/* ── 1. Entrega con plazo y remito correlativo ── */
const plazo = sumar(hoy, 45);
const e1 = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    {
      tipo: "consignacion",
      fecha: hoy,
      clienteId: cli.id,
      loteId: "",
      observaciones: "exhibidor",
      rendirAntesDe: plazo,
      items: [{ productoId: p.id, cantidad: 10 }],
    },
    actor.id,
  ),
);
assert.ok(e1.ok, !e1.ok ? e1.error : "");
assert.ok(e1.remitoId);
assert.equal(await deposito(), 40);
const [c1] = await db
  .select()
  .from(s.consignaciones)
  .where(eq(s.consignaciones.clienteId, cli.id));
assert.equal(c1.rendirAntesDe, plazo);
assert.equal(c1.remitoId, e1.remitoId);
const r1 = await remitoCompleto(e1.remitoId!);
assert.ok(r1);
assert.equal(r1.lineasRemito[0].cantidad, 10);
assert.ok(r1.leyenda.includes(plazo.split("-").reverse().join("/")));
assert.equal(r1.numeroTexto, numeroRemito(r1.puntoVenta, r1.numero));
const pdf = await pdfRemito(r1);
assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
const ae = await asientoDe(e1.id);
assert.deepEqual(
  ae.map((l) => [l.codigo, Number(l.debe), Number(l.haber)]),
  [
    ["1.1.3", 0, 1000],
    ["1.1.5", 1000, 0],
  ],
);

// Segunda entrega sin plazo explícito: toma el de configuración (30 d) y el número siguiente.
const e2 = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    {
      tipo: "consignacion",
      fecha: hoy,
      clienteId: cli.id,
      loteId: "",
      observaciones: "",
      items: [{ productoId: p.id, cantidad: 2 }],
    },
    actor.id,
  ),
);
assert.ok(e2.ok);
const r2 = await remitoCompleto(e2.remitoId!);
assert.equal(r2!.numero, r1.numero + 1);
assert.equal(r2!.rendirAntesDe, sumar(hoy, 30));

// Plazo anterior a la entrega: rechazado.
const malo = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    {
      tipo: "consignacion",
      fecha: hoy,
      clienteId: cli.id,
      loteId: "",
      observaciones: "",
      rendirAntesDe: sumar(hoy, -1),
      items: [{ productoId: p.id, cantidad: 1 }],
    },
    actor.id,
  ),
);
assert.equal(malo.ok, false);

/* ── 2. Rendición en un gesto ── */
const vista = await consignacionesPorCliente();
const yo = vista.clientes.find((c) => c.clienteId === cli.id)!;
assert.equal(yo.unidades, 12);
assert.equal(yo.estado, "al_dia");

// Exceso: vendido + devuelto > pendiente → rechazado sin tocar nada.
const exceso = await transaccion((tx) =>
  rendirEnTx(
    tx,
    {
      clienteId: cli.id,
      fecha: hoy,
      cobro: "despues",
      comprobante: "sistema",
      lineas: [
        { consignacionId: c1.id, vendido: 8, devuelto: 3, apto: true, precioNeto: 1000 },
      ],
    },
    actor.id,
  ),
);
assert.equal(exceso.ok, false);

const lineaE2 = yo.lineas.find((l) => l.id !== c1.id)!;
const rend = await transaccion((tx) =>
  rendirEnTx(
    tx,
    {
      clienteId: cli.id,
      fecha: hoy,
      cobro: "efectivo",
      comprobante: "sistema",
      lineas: [
        { consignacionId: c1.id, vendido: 4, devuelto: 3, apto: true, precioNeto: 1000 },
        { consignacionId: lineaE2.id, vendido: 0, devuelto: 1, apto: false, precioNeto: 0 },
      ],
    },
    actor.id,
  ),
);
assert.ok(rend.ok, !rend.ok ? rend.error : "");
assert.ok(rend.ventaId && rend.devolucionId && rend.reciboId);
assert.equal(rend.total, 4840); // 4 × 1000 neto, Factura B con IVA

const venta = await db.query.movimientos.findFirst({
  where: eq(s.movimientos.id, rend.ventaId!),
});
assert.equal(venta?.tipo, "venta_consignacion");
assert.equal(venta?.estadoFacturacion, "pendiente");
assert.equal(venta?.rendicionId, rend.id);
// D-87: sin comprobante no hay asiento ni deuda.
assert.equal((await asientoDe(rend.ventaId!)).length, 0);
const ccVenta = await db
  .select()
  .from(s.ccMovimientos)
  .where(eq(s.ccMovimientos.movimientoId, rend.ventaId!));
assert.equal(ccVenta.length, 0);
// Recibo a cuenta por Caja.
const recibo = await db.query.documentosTesoreria.findFirst({
  where: eq(s.documentosTesoreria.id, rend.reciboId!),
});
assert.equal(Number(recibo?.aCuenta), 4840);

// Devolución: 3 aptas vuelven al lote, 1 no apta es baja (5.1.8).
assert.equal(await deposito(), 38 + 3);
const ad = await asientoDe(rend.devolucionId!);
assert.deepEqual(
  ad.map((l) => [l.codigo, Number(l.debe), Number(l.haber)]),
  [
    ["1.1.3", 300, 0],
    ["1.1.5", 0, 400],
    ["5.1.8", 100, 0],
  ],
);

// Pendientes y renovación del plazo.
const [c1b] = await db.select().from(s.consignaciones).where(eq(s.consignaciones.id, c1.id));
assert.equal(c1b.entregadas - c1b.vendidas - c1b.devueltas, 3);
assert.equal(c1b.rendirAntesDe, sumar(hoy, 30));
const [c2b] = await db
  .select()
  .from(s.consignaciones)
  .where(eq(s.consignaciones.id, lineaE2.id));
assert.equal(c2b.entregadas - c2b.vendidas - c2b.devueltas, 1);
const [rr] = await db
  .select()
  .from(s.rendicionesConsignacion)
  .where(eq(s.rendicionesConsignacion.id, rend.id));
assert.equal(rr.unidadesVendidas, 4);
assert.equal(rr.unidadesDevueltas, 4);
assert.equal(rr.noAptas, 1);

/* ── 3. Al facturar nace el asiento, la deuda, y se imputa el pago a cuenta ── */
let numero = 50000 + Math.floor(Math.random() * 10000);
const wsfe = {
  ultimo: async () => numero,
  solicitar: async (_pv: number, _cb: number, n: number) => {
    numero = n;
    return { ok: true as const, numero: n, cae: "12345678901234", caeVencimiento: "2026-12-30" };
  },
  consultar: async () => null,
};
const journal = { buscar: async () => undefined, guardar: async () => {} };
const fId = await emitirComo(
  {
    solicitudId: crypto.randomUUID(),
    tipo: "factura" as const,
    clienteId: cli.id,
    fecha: hoy,
    condicionVenta: "Cuenta corriente" as const,
    movimientoId: rend.ventaId!,
    facturaRefId: null,
    // En la vinculada los ítems salen de la venta; este se ignora.
    items: [
      { productoId: p.id, descripcion: p.nombre, cantidad: 4, precioNeto: 1000, precioBruto: 1210, ancla: "neto" as const },
    ],
    observaciones: "",
    motivo: "",
    alcance: "total" as const,
    vuelveStock: false,
  },
  actor.id,
  wsfe,
  journal,
);
assert.ok(fId);
const av = await asientoDe(rend.ventaId!);
const cuenta = (c: string) => av.find((l) => l.codigo === c);
assert.equal(Number(cuenta("1.1.4")?.debe), 4840);
assert.equal(Number(cuenta("4.1.1")?.haber), 4000);
assert.equal(Number(cuenta("2.1.2")?.haber), 840);
assert.equal(Number(cuenta("5.1.1")?.debe), 400);
assert.equal(Number(cuenta("1.1.5")?.haber), 400);
const deuda = await db
  .select()
  .from(s.ccMovimientos)
  .where(
    and(
      eq(s.ccMovimientos.movimientoId, rend.ventaId!),
      eq(s.ccMovimientos.origen, "venta_credito"),
    ),
  );
assert.equal(deuda.length, 1);
assert.equal(Number(deuda[0].debe), 4840);
// El crédito a cuenta del recibo quedó usado contra la factura.
const [credito] = await db.execute<{ libre: string }>(sql`
  select coalesce(sum(coalesce(a_cuenta,0) - coalesce(credito_usado,0)),0)::text as libre
  from documentos_tesoreria
  where tercero_id = ${cli.id} and estado = 'confirmado'`);
assert.equal(Number(credito.libre), 0);

// Toda la base sigue balanceada.
const desbalance = await db.execute(sql`
  select a.id from asientos a join asiento_lineas l on l.asiento_id = a.id
  group by a.id having abs(sum(l.debe) - sum(l.haber)) > 0.009`);
assert.equal(desbalance.length, 0);

console.log(
  "OK: entrega con plazo y remito correlativo (PDF), rendición en un gesto (venta pendiente sin asiento, recibo a cuenta, devolución apta/no apta a 5.1.8, plazo renovado), asiento + deuda + imputación al facturar.",
);
process.exit(0);
