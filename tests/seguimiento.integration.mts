import assert from "node:assert/strict";
process.env.DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:54329/postgres";
const { db } = await import("../src/db/index");
const s = await import("../src/db/schema");
const { and, eq } = await import("drizzle-orm");
const { transaccion } = await import("../src/features/movimientos/lib/tx");
const { crearMovimientoEnTx } = await import("../src/features/movimientos/lib/crear");
const ops = await import("../src/features/seguimiento/lib/ops");
const q = await import("../src/features/seguimiento/queries");
const { hoyStock } = await import("../src/features/stock/schema");

const hoy = hoyStock();
const suf = crypto.randomUUID().slice(0, 6);

const [actor] = await db
  .insert(s.perfiles)
  .values({ id: crypto.randomUUID(), nombre: "Gina prueba", rol: "admin" })
  .returning();
const [prod] = await db
  .insert(s.productos)
  .values({ sku: `SEG-${suf}`, nombre: "Crema muestra", ppp: "200" })
  .returning();
const [lote] = await db
  .insert(s.lotes)
  .values({ nombre: `SEG ${suf}`, fechaVencimiento: "2090-01-01" })
  .returning();
await db.insert(s.stockLotes).values({ productoId: prod.id, loteId: lote.id, unidadesEnDeposito: 30 });
const [clienteExistente] = await db
  .insert(s.clientes)
  .values({ razonSocial: `Vete Existente ${suf}`, tipo: "veterinaria", condicionIva: "consumidor_final" })
  .returning();

/* ── 1. Alta en etapa avanzada (D-95): historia hecha + próxima pendiente ── */
const alta = await ops.crearProspectoComo(
  {
    nombre: `Pet Shop Lucila ${suf}`,
    tipo: "pet_shop",
    instagram: `@lucila${suf}`,
    direccion: "Av. Libertador 100",
    provincia: "Buenos Aires",
    localidad: "Vicente López",
    etapa: "MUESTRA",
    historia: "le dejamos 2 cremas en la feria",
    proxima: { tipo: "LLAMADA", fecha: hoy },
    etiquetas: [1, 3],
  },
  actor.id,
);
assert.ok(alta.ok, !alta.ok ? alta.error : "");
const pid = alta.id;
let acs = await db.select().from(s.prospectoAcciones).where(eq(s.prospectoAcciones.prospectoId, pid));
assert.equal(acs.length, 2);
assert.equal(acs.filter((a) => a.hecha).length, 1);
assert.equal(acs.find((a) => !a.hecha)?.tipo, "LLAMADA");

// Más de dos etiquetas: rechazo.
const tres = await ops.crearProspectoComo(
  { nombre: `Otro ${suf}`, tipo: "particular", etapa: "PROSPECTO", proxima: { tipo: "VISITA", fecha: hoy }, etiquetas: [1, 2, 3] },
  actor.id,
);
assert.ok(!tres.ok);

/* ── 2. Duplicados: mismo nombre que un cliente → aviso, salvo confirmación ── */
const dup = await ops.crearProspectoComo(
  { nombre: clienteExistente.razonSocial, tipo: "veterinaria", etapa: "PROSPECTO", proxima: { tipo: "VISITA", fecha: hoy } },
  actor.id,
);
assert.ok(!dup.ok && dup.duplicados?.[0]?.clienteId === clienteExistente.id);
const dupIg = await ops.duplicados("zz", `lucila${suf}`);
assert.equal(dupIg[0]?.prospectoId, pid);
const dupOk = await ops.crearProspectoComo(
  {
    nombre: clienteExistente.razonSocial,
    tipo: "veterinaria",
    etapa: "PROSPECTO",
    proxima: { tipo: "VISITA", fecha: hoy },
    confirmaDuplicado: true,
  },
  actor.id,
);
assert.ok(dupOk.ok);

/* ── 3. Muestra: Tester con el prospecto como destino (D-96) ── */
const t = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    { tipo: "tester", fecha: hoy, clienteId: "", prospectoId: pid, loteId: "", items: [{ productoId: prod.id, cantidad: 3 }] },
    actor.id,
  ),
);
assert.ok(t.ok, !t.ok ? t.error : "");
let vista = (await q.seguimiento()).prospectos.find((p) => p.id === pid)!;
assert.equal(vista.muestrasU, 3);
assert.equal(vista.muestrasCosto, 600);
assert.equal(vista.proxima?.tipo, "LLAMADA");
assert.ok((await q.prospectosParaMovimientos()).some((p) => p.id === pid));

/* ── 4. Cambio de etapa: cierra pendientes, registra el cambio, crea la próxima ── */
const sinProx = await ops.cambiarEtapaComo({ prospectoId: pid, etapa: "PRESENTACION" }, actor.id);
assert.ok(!sinProx.ok);
const ce = await ops.cambiarEtapaComo(
  { prospectoId: pid, etapa: "PRESENTACION", nota: "vio la línea", proxima: { tipo: "SEGUIMIENTO", fecha: "2090-01-10" } },
  actor.id,
);
assert.ok(ce.ok);
acs = await db.select().from(s.prospectoAcciones).where(eq(s.prospectoAcciones.prospectoId, pid));
assert.equal(acs.filter((a) => !a.hecha).length, 1);
const cambio = acs.find((a) => a.tipo === "CAMBIO_ETAPA")!;
assert.equal(cambio.etapaDesde, "MUESTRA");
assert.equal(cambio.etapaHasta, "PRESENTACION");

/* ── 5. Hecha con próxima ── */
const pend = acs.find((a) => !a.hecha)!;
const h = await ops.marcarHechaComo(
  { accionId: pend.id, nota: "quiere 6", proxima: { tipo: "VISITA", fecha: "2090-02-01" } },
  actor.id,
);
assert.ok(h.ok);
assert.ok(!(await ops.marcarHechaComo({ accionId: pend.id }, actor.id)).ok);

/* ── 6. Perdido pide motivo; se puede reactivar ── */
const [otro] = await db.select().from(s.prospectos).where(eq(s.prospectos.id, dupOk.ok ? dupOk.id : ""));
assert.ok(!(await ops.cambiarEtapaComo({ prospectoId: otro.id, etapa: "PERDIDO" }, actor.id)).ok);
assert.ok((await ops.cambiarEtapaComo({ prospectoId: otro.id, etapa: "PERDIDO", motivo: "Precio" }, actor.id)).ok);
const [perd] = await db.select().from(s.prospectos).where(eq(s.prospectos.id, otro.id));
assert.equal(perd.perdidoMotivo, "Precio");
assert.equal(
  (await db.select().from(s.prospectoAcciones).where(and(eq(s.prospectoAcciones.prospectoId, otro.id), eq(s.prospectoAcciones.hecha, false)))).length,
  0,
);

/* ── 7. Conversión vinculando una venta pendiente de facturar; sin documento → datos incompletos ── */
const v = await transaccion((tx) =>
  crearMovimientoEnTx(
    tx,
    {
      tipo: "venta",
      fecha: hoy,
      clienteId: clienteExistente.id,
      medioPago: "transferencia",
      loteId: "",
      items: [{ productoId: prod.id, cantidad: 6, precioNeto: 1000 }],
    },
    actor.id,
  ),
);
assert.ok(v.ok, !v.ok ? v.error : "");
const [ventaRow] = await db.select().from(s.movimientos).where(eq(s.movimientos.id, v.id));
assert.equal(ventaRow.estadoFacturacion, "pendiente");
assert.ok((await q.ventasVinculables()).some((x) => x.id === v.id));

const conv = await ops.convertirComo(
  { prospectoId: pid, camino: "vincular", movimientoId: v.id, condicionIva: "consumidor_final" },
  actor.id,
);
assert.ok(conv.ok, !conv.ok ? conv.error : "");
assert.equal(conv.siguiente, null);
const [pr] = await db.select().from(s.prospectos).where(eq(s.prospectos.id, pid));
assert.equal(pr.etapa, "PRIMERA_COMPRA");
assert.equal(pr.clienteId, conv.clienteId);
const [nuevoCli] = await db.select().from(s.clientes).where(eq(s.clientes.id, conv.clienteId));
assert.equal(nuevoCli.domLocalidad, "Vicente López");
assert.equal(nuevoCli.tipo, "pet_shop");
assert.equal(nuevoCli.sociaResponsable, "Gina prueba");
const [ventaDespues] = await db.select().from(s.movimientos).where(eq(s.movimientos.id, v.id));
assert.equal(ventaDespues.clienteId, conv.clienteId);
const [testerDespues] = await db.select().from(s.movimientos).where(eq(s.movimientos.id, t.ok ? t.id : ""));
assert.equal(testerDespues.clienteId, conv.clienteId);
assert.equal(await q.clienteIncompleto(conv.clienteId), true);
assert.equal(await q.clienteIncompleto(clienteExistente.id), false); // no vino del seguimiento
assert.ok((await q.clientesIncompletos()).some((c) => c.id === conv.clienteId));
vista = (await q.seguimiento()).prospectos.find((p) => p.id === pid)!;
assert.equal(vista.ventas.length, 1);
assert.equal(vista.muestrasU, 3);
assert.equal(vista.clienteIncompleto, true);
assert.ok(!(await ops.convertirComo({ prospectoId: pid, camino: "con_factura" }, actor.id)).ok);

// Con DNI → completo; el camino "sin factura" lleva a Movimientos con el comprobante precargado.
const p2 = await ops.crearProspectoComo(
  { nombre: `Groomer ${suf}`, tipo: "groomer", etapa: "CONTACTADO", proxima: { tipo: "VISITA", fecha: hoy } },
  actor.id,
);
assert.ok(p2.ok);
const conv2 = await ops.convertirComo(
  { prospectoId: p2.id, camino: "sin_factura", docTipo: "dni", docNumero: "30.123.456" },
  actor.id,
);
assert.ok(conv2.ok, !conv2.ok ? conv2.error : "");
assert.match(conv2.siguiente ?? "", /comprobante=sin_comprobante/);
assert.equal(await q.clienteIncompleto(conv2.clienteId), false);

// RI con CUIT pero sin domicilio → incompleto.
const p3 = await ops.crearProspectoComo(
  { nombre: `Distribuidora ${suf}`, tipo: "distribuidor", etapa: "PRESENTACION", proxima: { tipo: "VISITA", fecha: hoy } },
  actor.id,
);
assert.ok(p3.ok);
const conv3 = await ops.convertirComo(
  { prospectoId: p3.id, camino: "consignacion", condicionIva: "responsable_inscripto", docTipo: "cuit", docNumero: "20-12345678-6" },
  actor.id,
);
assert.ok(conv3.ok, !conv3.ok ? conv3.error : "");
assert.match(conv3.siguiente ?? "", /^\/consignaciones\?entregar=/);
assert.equal(await q.clienteIncompleto(conv3.clienteId), true);

/* ── 8. Inicio (v1.14): datos incompletos y acciones del seguimiento ── */
const { datosInicio } = await import("../src/features/inicio/queries");
const ini = await datosInicio(actor.id);
assert.ok(ini.lineas.some((l) => l.tipo === "clientes_incompletos"));
assert.ok(!ini.lineas.some((l) => l.tipo === "seguimiento_accion" && l.href.endsWith(pid)));

console.log("seguimiento: ok");
process.exit(0);
