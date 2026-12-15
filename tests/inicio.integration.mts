import assert from "node:assert/strict";
process.env.DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { eq } = await import("drizzle-orm");
const { transaccion } = await import("../src/features/movimientos/lib/tx");
const { crearMovimientoEnTx } = await import("../src/features/movimientos/lib/crear");
const ops = await import("../src/features/seguimiento/lib/ops");
const { datosInicio } = await import("../src/features/inicio/queries");
const { firmaLinea, ordenarLineas, urgenciaPorFecha } = await import("../src/features/inicio/schema");
const { hoyStock } = await import("../src/features/stock/schema");

const hoy = hoyStock();
const suf = crypto.randomUUID().slice(0, 6);
const sumar = (iso: string, d: number) => {
  const x = new Date(`${iso}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
};

/* ── Reglas puras ── */
assert.equal(urgenciaPorFecha(sumar(hoy, -1), hoy), "VENCIDO");
assert.equal(urgenciaPorFecha(hoy, hoy), "HOY");
assert.equal(urgenciaPorFecha(sumar(hoy, 1), hoy), "NORMAL");
const base = { tipo: "x", modulo: "m", icono: "", detalle: "", responsableId: null, responsable: null, href: "/", boton: "" };
const ord = ordenarLineas([
  { ...base, clave: "c", titulo: "normal", fecha: hoy, urgencia: "NORMAL" },
  { ...base, clave: "b", titulo: "hoy", fecha: hoy, urgencia: "HOY" },
  { ...base, clave: "a2", titulo: "vencida nueva", fecha: sumar(hoy, -1), urgencia: "VENCIDO" },
  { ...base, clave: "a1", titulo: "vencida vieja", fecha: sumar(hoy, -5), urgencia: "VENCIDO" },
]);
assert.deepEqual(
  ord.map((l) => l.titulo),
  ["vencida vieja", "vencida nueva", "hoy", "normal"],
);

/* ── Datos ── */
const [gina] = await db.insert(s.perfiles).values({ id: crypto.randomUUID(), nombre: "Gina", rol: "ventas" }).returning();
const [nati] = await db.insert(s.perfiles).values({ id: crypto.randomUUID(), nombre: "Natividad", rol: "ventas" }).returning();
const [prod] = await db.insert(s.productos).values({ sku: `INI-${suf}`, nombre: "Crema inicio", ppp: "100" }).returning();
const [lote] = await db.insert(s.lotes).values({ nombre: `INI ${suf}`, fechaVencimiento: "2090-01-01" }).returning();
await db.insert(s.stockLotes).values({ productoId: prod.id, loteId: lote.id, unidadesEnDeposito: 50 });
const [cli] = await db
  .insert(s.clientes)
  .values({ razonSocial: `Cliente inicio ${suf}`, tipo: "pet_shop", condicionIva: "consumidor_final" })
  .returning();

const antes = await datosInicio(nati.id);
const ventasAntes = antes.numeros.find((n) => n.id === "ventas")!.valor;

/* ── 1. Venta pendiente de facturar → línea para Nati; no suma a Ventas del mes (D-87) ── */
const v = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    { tipo: "venta", fecha: hoy, clienteId: cli.id, medioPago: "transferencia", loteId: "", items: [{ productoId: prod.id, cantidad: 2, precioNeto: 500 }] },
    gina.id,
  ),
);
assert.ok(v.ok, !v.ok ? v.error : "");
let d = await datosInicio(nati.id);
const venta = d.lineas.find((l) => l.tipo === "ventas_sin_facturar")!;
assert.ok(venta, "falta la línea de ventas sin facturar");
assert.equal(venta.responsableId, nati.id); // "Nati" → Natividad
assert.equal(venta.href, "/movimientos?fact=pendientes");
assert.equal(d.numeros.find((n) => n.id === "ventas")!.valor, ventasAntes);
assert.ok(d.numeros.find((n) => n.id === "ventas")!.detalle.some((x) => x.texto.includes("sin facturar")));

/* ── 2. Venta sin comprobante sí suma a Ventas del mes ── */
const v2 = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    {
      tipo: "venta",
      fecha: hoy,
      clienteId: cli.id,
      medioPago: "efectivo",
      loteId: "",
      comprobante: "sin_comprobante",
      items: [{ productoId: prod.id, cantidad: 1, precioNeto: 1000 }],
    },
    gina.id,
  ),
);
assert.ok(v2.ok, !v2.ok ? v2.error : "");
d = await datosInicio(nati.id);
assert.equal(Math.round(d.numeros.find((n) => n.id === "ventas")!.valor - ventasAntes), 1000);

/* ── 3. Acción vencida del seguimiento → línea vencida de la responsable ── */
const p = await ops.crearProspectoComo(
  {
    nombre: `Veterinaria inicio ${suf}`,
    tipo: "veterinaria",
    etapa: "CONTACTADO",
    responsableId: gina.id,
    proxima: { tipo: "LLAMADA", fecha: sumar(hoy, -3), nota: "preguntar por la crema" },
  },
  gina.id,
);
assert.ok(p.ok);
d = await datosInicio(gina.id);
const acc = d.lineas.find((l) => l.tipo === "seguimiento_accion" && l.href === `/seguimiento?p=${p.ok ? p.id : ""}`)!;
assert.ok(acc);
assert.equal(acc.urgencia, "VENCIDO");
assert.equal(acc.responsableId, gina.id);
assert.match(acc.titulo, /^Llamar a /);
assert.match(acc.detalle, /vencida hace 3 días/);
// Las vencidas van antes que las de hoy.
const iVenc = d.lineas.findIndex((l) => l === acc);
const iHoy = d.lineas.findIndex((l) => l.urgencia === "HOY");
assert.ok(iHoy === -1 || iVenc < iHoy);

/* ── 4. Tilde "visto": vale con la misma firma y el mismo día; caduca si cambia ── */
await db.insert(s.inicioVistos).values({ usuarioId: gina.id, tipoLinea: acc.tipo, clave: acc.clave, firma: firmaLinea(acc), fecha: hoy });
d = await datosInicio(gina.id);
assert.equal(d.lineas.find((l) => l.clave === acc.clave)!.visto, true);
// Otro usuario no lo ve tildado.
assert.equal((await datosInicio(nati.id)).lineas.find((l) => l.clave === acc.clave)!.visto, false);
// El tilde de ayer ya no vale.
await db.update(s.inicioVistos).set({ fecha: sumar(hoy, -1) }).where(eq(s.inicioVistos.usuarioId, gina.id));
assert.equal((await datosInicio(gina.id)).lineas.find((l) => l.clave === acc.clave)!.visto, false);
// Si la línea cambia (otra firma), vuelve.
await db.update(s.inicioVistos).set({ fecha: hoy, firma: "otra" }).where(eq(s.inicioVistos.usuarioId, gina.id));
assert.equal((await datosInicio(gina.id)).lineas.find((l) => l.clave === acc.clave)!.visto, false);

/* ── 5. Conteo a medias → línea de quien lo empezó ── */
const [conteo] = await db.insert(s.conteosStock).values({ usuarioId: gina.id, estado: "BORRADOR", fecha: sumar(hoy, -2), tipo: "general" }).returning();
d = await datosInicio(nati.id);
const lc = d.lineas.find((l) => l.tipo === "conteo_abierto" && l.clave === conteo.id)!;
assert.ok(lc);
assert.equal(lc.responsableId, gina.id);
assert.equal(lc.urgencia, "HOY");
await db.delete(s.conteosStock).where(eq(s.conteosStock.id, conteo.id));

/* ── 6. Seis avisos y cinco números, siempre ── */
assert.equal(d.avisos.length, 6);
assert.deepEqual(
  d.numeros.map((n) => n.id),
  ["disponible", "cobrar", "pagar", "ventas", "bruto"],
);
const seg = d.avisos.find((a) => a.id === "seguimiento")!;
assert.equal(seg.tono, "ambar"); // hay acciones vencidas

console.log("OK: Inicio — orden por urgencia, Mías por responsable (socia por nombre), ventas sin facturar fuera de Ventas del mes, acción vencida del seguimiento, tilde visto que caduca, conteo a medias, avisos y números.");
process.exit(0);
