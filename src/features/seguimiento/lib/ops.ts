import "server-only";

import { and, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";

import { db } from "@/db";
import { clientes, movimientos, perfiles, prospectoAcciones, prospectos } from "@/db/schema";
import { nombreCliente } from "@/features/clientes/schema";
import { hoyStock } from "@/features/stock/schema";

import {
  altaProspectoInput,
  cambioEtapaInput,
  conversionInput,
  ETAPA,
  hechaInput,
  type AltaProspectoInput,
  type CambioEtapaInput,
  type ConversionInput,
  type Etapa,
  type HechaInput,
} from "../schema";

/* Lógica del seguimiento sin sesión (las Server Actions la envuelven con
 * requireRole + auditoría); así se puede probar contra la base. */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type Duplicado = {
  clienteId?: string;
  prospectoId?: string;
  nombre: string;
  donde: "Clientes" | "Seguimiento";
};

const msg = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? "Datos inválidos.";
const sinArroba = (ig: string | null | undefined) =>
  (ig ?? "").trim().replace(/^@/, "").toLowerCase();

/** Regla inversa de §7: nombre o Instagram que ya está en Clientes o en el seguimiento. */
export async function duplicados(
  nombre: string,
  instagram?: string | null,
  excluirId?: string,
): Promise<Duplicado[]> {
  const n = nombre.trim();
  const ig = sinArroba(instagram);
  if (n.length < 3 && !ig) return [];
  const [cs, ps] = await Promise.all([
    db
      .select({ id: clientes.id, razonSocial: clientes.razonSocial, nombreFantasia: clientes.nombreFantasia })
      .from(clientes)
      .where(
        or(
          n.length >= 3 ? sql`lower(${clientes.razonSocial}) = lower(${n})` : sql`false`,
          n.length >= 3 ? sql`lower(coalesce(${clientes.nombreFantasia}, '')) = lower(${n})` : sql`false`,
          ig ? ilike(clientes.notas, `%${ig}%`) : sql`false`,
        ),
      )
      .limit(5),
    db
      .select({ id: prospectos.id, nombre: prospectos.nombre })
      .from(prospectos)
      .where(
        and(
          excluirId ? ne(prospectos.id, excluirId) : sql`true`,
          isNull(prospectos.clienteId),
          or(
            n.length >= 3 ? sql`lower(${prospectos.nombre}) = lower(${n})` : sql`false`,
            ig
              ? sql`lower(replace(coalesce(${prospectos.instagram}, ''), '@', '')) = ${ig}`
              : sql`false`,
          ),
        ),
      )
      .limit(5),
  ]);
  return [
    ...cs.map((c) => ({ clienteId: c.id, nombre: nombreCliente(c), donde: "Clientes" as const })),
    ...ps.map((p) => ({ prospectoId: p.id, nombre: p.nombre, donde: "Seguimiento" as const })),
  ];
}

async function cerrarPendientes(tx: Tx, prospectoId: string) {
  await tx
    .update(prospectoAcciones)
    .set({ hecha: true, hechaEn: new Date() })
    .where(and(eq(prospectoAcciones.prospectoId, prospectoId), eq(prospectoAcciones.hecha, false)));
}

export async function crearProspectoComo(
  raw: AltaProspectoInput,
  actorId: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string; duplicados?: Duplicado[] }> {
  const p = altaProspectoInput.safeParse(raw);
  if (!p.success) return { ok: false, error: msg(p.error) };
  const d = p.data;
  if (!d.confirmaDuplicado) {
    const dups = await duplicados(d.nombre, d.instagram);
    if (dups.length)
      return { ok: false, error: `Ya existe "${dups[0].nombre}" en ${dups[0].donde}.`, duplicados: dups };
  }
  const hoy = hoyStock();
  const id = await db.transaction(async (tx) => {
    const [nuevo] = await tx
      .insert(prospectos)
      .values({
        nombre: d.nombre,
        tipo: d.tipo,
        contacto: d.contacto ?? null,
        telefono: d.telefono ?? null,
        mail: d.mail ?? null,
        instagram: d.instagram ?? null,
        direccion: d.direccion ?? null,
        provincia: d.provincia ?? null,
        localidad: d.localidad ?? null,
        canal: d.canal ?? null,
        responsableId: d.responsableId === undefined ? actorId : d.responsableId,
        notas: d.notas ?? null,
        etapa: d.etapa,
        etiquetas: d.etiquetas,
        fechaAlta: hoy,
        creadoPor: actorId,
      })
      .returning({ id: prospectos.id });
    // D-95: si entra en una etapa avanzada, lo anterior queda como acción hecha.
    if (d.historia || d.etapa !== "PROSPECTO")
      await tx.insert(prospectoAcciones).values({
        prospectoId: nuevo.id,
        tipo: "SEGUIMIENTO",
        fecha: hoy,
        nota: `Qué pasó hasta ahora: ${d.historia ?? `se registró en "${ETAPA[d.etapa].nombre}"`}`,
        usuarioId: actorId,
        hecha: true,
        hechaEn: new Date(),
      });
    await tx.insert(prospectoAcciones).values({
      prospectoId: nuevo.id,
      tipo: d.proxima.tipo,
      fecha: d.proxima.fecha,
      nota: d.proxima.nota ?? null,
      usuarioId: actorId,
    });
    return nuevo.id;
  });
  return { ok: true, id };
}

/** Cambio de etapa (§4): cierra las pendientes, registra el cambio y crea la próxima. */
export async function cambiarEtapaComo(
  raw: CambioEtapaInput,
  actorId: string,
): Promise<{ ok: true; desde: string } | { ok: false; error: string }> {
  const p = cambioEtapaInput.safeParse(raw);
  if (!p.success) return { ok: false, error: msg(p.error) };
  const d = p.data;
  if (d.etapa !== "PERDIDO" && !d.proxima) return { ok: false, error: "Falta la próxima acción." };
  const hoy = hoyStock();
  return db.transaction(async (tx) => {
    const [pr] = await tx.select().from(prospectos).where(eq(prospectos.id, d.prospectoId)).for("update");
    if (!pr) return { ok: false as const, error: "No se encontró el prospecto." };
    if (pr.etapa === "PRIMERA_COMPRA")
      return { ok: false as const, error: "Ya es cliente: su seguimiento sigue en Clientes." };
    if (pr.etapa === d.etapa) return { ok: true as const, desde: pr.etapa };
    await cerrarPendientes(tx, pr.id);
    await tx
      .update(prospectos)
      .set({
        etapa: d.etapa,
        perdidoMotivo: d.etapa === "PERDIDO" ? d.motivo! : null,
        perdidoEn: d.etapa === "PERDIDO" ? hoy : null,
      })
      .where(eq(prospectos.id, pr.id));
    const desde = ETAPA[pr.etapa as Etapa]?.nombre ?? pr.etapa;
    await tx.insert(prospectoAcciones).values({
      prospectoId: pr.id,
      tipo: "CAMBIO_ETAPA",
      fecha: hoy,
      nota: [`${desde} → ${ETAPA[d.etapa].nombre}`, d.etapa === "PERDIDO" ? d.motivo : null, d.nota]
        .filter(Boolean)
        .join(" · "),
      usuarioId: actorId,
      hecha: true,
      hechaEn: new Date(),
      etapaDesde: pr.etapa,
      etapaHasta: d.etapa,
    });
    if (d.etapa !== "PERDIDO" && d.proxima)
      await tx.insert(prospectoAcciones).values({
        prospectoId: pr.id,
        tipo: d.proxima.tipo,
        fecha: d.proxima.fecha,
        nota: d.proxima.nota ?? null,
        usuarioId: actorId,
      });
    return { ok: true as const, desde: pr.etapa };
  });
}

/** "Hecha" (§5): la pendiente pasa a hecha hoy, con "qué pasó" y la próxima opcional. */
export async function marcarHechaComo(
  raw: HechaInput,
  actorId: string,
): Promise<{ ok: true; prospectoId: string } | { ok: false; error: string }> {
  const p = hechaInput.safeParse(raw);
  if (!p.success) return { ok: false, error: msg(p.error) };
  const d = p.data;
  const hoy = hoyStock();
  return db.transaction(async (tx) => {
    const [a] = await tx
      .select()
      .from(prospectoAcciones)
      .where(eq(prospectoAcciones.id, d.accionId))
      .for("update");
    if (!a) return { ok: false as const, error: "No se encontró la acción." };
    if (a.hecha) return { ok: false as const, error: "Esa acción ya estaba hecha." };
    await tx
      .update(prospectoAcciones)
      .set({
        hecha: true,
        hechaEn: new Date(),
        fecha: hoy,
        nota: [a.nota, d.nota].filter(Boolean).join(" · ") || null,
        usuarioId: actorId,
      })
      .where(eq(prospectoAcciones.id, a.id));
    if (d.proxima)
      await tx.insert(prospectoAcciones).values({
        prospectoId: a.prospectoId,
        tipo: d.proxima.tipo,
        fecha: d.proxima.fecha,
        nota: d.proxima.nota ?? null,
        usuarioId: actorId,
      });
    return { ok: true as const, prospectoId: a.prospectoId };
  });
}

/**
 * Primera compra (§7, D-97/D-102): crea la ficha en Clientes con los datos del
 * prospecto (lo fiscal es opcional: si falta, queda "Datos incompletos"), la
 * vincula 1:1 y pasa el prospecto a Primera compra.
 */
export async function convertirComo(
  raw: ConversionInput,
  actorId: string,
): Promise<{ ok: true; clienteId: string; siguiente: string | null } | { ok: false; error: string }> {
  const p = conversionInput.safeParse(raw);
  if (!p.success) return { ok: false, error: msg(p.error) };
  const d = p.data;
  const doc = (d.docNumero ?? "").replace(/\D/g, "");
  const docTipo = doc ? (d.docTipo === "sin_doc" ? (doc.length === 11 ? "cuit" : "dni") : d.docTipo) : "sin_doc";
  if (docTipo === "cuit" && doc.length !== 11) return { ok: false, error: "El CUIT tiene que tener 11 dígitos." };
  if (docTipo === "dni" && (doc.length < 7 || doc.length > 8))
    return { ok: false, error: "El DNI tiene que tener 7 u 8 dígitos." };
  const hoy = hoyStock();

  const r = await db.transaction(async (tx) => {
    const [pr] = await tx
      .select({ p: prospectos, responsable: perfiles.nombre })
      .from(prospectos)
      .leftJoin(perfiles, eq(perfiles.id, prospectos.responsableId))
      .where(eq(prospectos.id, d.prospectoId))
      .for("update", { of: prospectos });
    if (!pr) return { ok: false as const, error: "No se encontró el prospecto." };
    if (pr.p.clienteId) return { ok: false as const, error: "Este prospecto ya es cliente." };
    if (docTipo !== "sin_doc") {
      const existe = await tx.query.clientes.findFirst({
        where: and(eq(clientes.docTipo, docTipo), eq(clientes.docNumero, doc)),
        columns: { id: true, razonSocial: true },
      });
      if (existe)
        return {
          ok: false as const,
          error: `Ya hay un cliente con ese ${docTipo.toUpperCase()}: ${existe.razonSocial}. Revisá que no sea el mismo.`,
        };
    }
    let fechaCompra = hoy;
    if (d.camino === "vincular") {
      const [v] = await tx
        .select()
        .from(movimientos)
        .where(
          and(
            eq(movimientos.id, d.movimientoId!),
            inArray(movimientos.tipo, ["venta", "venta_consignacion"]),
            eq(movimientos.estado, "vigente"),
          ),
        )
        .for("update");
      if (!v) return { ok: false as const, error: "No se encontró la venta." };
      // Solo una venta todavía sin comprobante: no tiene asiento ni deuda (D-87),
      // así que cambiarle el cliente no deja nada colgado.
      if (v.estadoFacturacion !== "pendiente")
        return {
          ok: false as const,
          error: "Solo se puede vincular una venta pendiente de facturar (todavía sin comprobante).",
        };
      fechaCompra = v.fecha;
    }
    const pp = pr.p;
    const [c] = await tx
      .insert(clientes)
      .values({
        razonSocial: d.razonSocial ?? pp.nombre,
        nombreFantasia: pp.nombre,
        tipo: pp.tipo,
        docTipo,
        docNumero: docTipo === "sin_doc" ? null : doc,
        condicionIva: d.condicionIva,
        domCalle: d.domCalle ?? pp.direccion,
        domLocalidad: pp.localidad,
        domProvincia: pp.provincia,
        contactoNombre: pp.contacto,
        telefono: pp.telefono,
        mailContacto: pp.mail,
        direccionEntrega: pp.direccion,
        condicionPago: d.condicionPago,
        canal: pp.canal,
        sociaResponsable: pr.responsable,
        notas: [pp.instagram ? `Instagram: ${pp.instagram}` : null, pp.notas].filter(Boolean).join("\n") || null,
        creadoPor: actorId,
        modificadoPor: actorId,
      })
      .returning({ id: clientes.id });
    if (d.camino === "vincular")
      await tx.update(movimientos).set({ clienteId: c.id }).where(eq(movimientos.id, d.movimientoId!));
    // Las muestras y presentaciones del prospecto pasan a referenciar también al cliente.
    await tx
      .update(movimientos)
      .set({ clienteId: c.id })
      .where(and(eq(movimientos.prospectoId, pp.id), isNull(movimientos.clienteId)));
    await cerrarPendientes(tx, pp.id);
    await tx
      .update(prospectos)
      .set({ etapa: "PRIMERA_COMPRA", clienteId: c.id, fechaPrimeraCompra: fechaCompra, perdidoMotivo: null, perdidoEn: null })
      .where(eq(prospectos.id, pp.id));
    await tx.insert(prospectoAcciones).values({
      prospectoId: pp.id,
      tipo: "CAMBIO_ETAPA",
      fecha: hoy,
      nota: `${ETAPA[pp.etapa as Etapa]?.nombre ?? pp.etapa} → Primera compra · pasa a Clientes${
        d.camino === "vincular" ? " · venta vinculada" : ""
      }`,
      usuarioId: actorId,
      hecha: true,
      hechaEn: new Date(),
      etapaDesde: pp.etapa,
      etapaHasta: "PRIMERA_COMPRA",
    });
    return { ok: true as const, clienteId: c.id };
  });
  if (!r.ok) return r;
  const siguiente =
    d.camino === "con_factura"
      ? `/movimientos/nuevo?tipo=venta&cliente=${r.clienteId}`
      : d.camino === "sin_factura"
        ? `/movimientos/nuevo?tipo=venta&cliente=${r.clienteId}&comprobante=sin_comprobante`
        : d.camino === "consignacion"
          ? `/consignaciones?entregar=${r.clienteId}`
          : null;
  return { ok: true, clienteId: r.clienteId, siguiente };
}
