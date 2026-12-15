import "server-only";

import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  clientes,
  configuracionSeguimiento,
  etiquetasSeguimiento,
  movimientoItems,
  movimientos,
  perfiles,
  productos,
  prospectoAcciones,
  prospectos,
} from "@/db/schema";
import { nombreCliente } from "@/features/clientes/schema";
import { hoyStock } from "@/features/stock/schema";

import {
  datosIncompletos,
  esActivo,
  type AccionVista,
  type Etapa,
  type Etiqueta,
  type MuestraVista,
  type ProspectoVista,
  type TipoAccion,
} from "./schema";

export async function configSeguimiento() {
  const [c] = await db.select().from(configuracionSeguimiento).limit(1);
  return { diasFrio: c?.diasFrio ?? 30 };
}

export async function etiquetas(): Promise<Etiqueta[]> {
  return db.select().from(etiquetasSeguimiento).orderBy(asc(etiquetasSeguimiento.orden));
}

const diasEntre = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Todo el seguimiento en memoria: son decenas o cientos de prospectos. */
export async function seguimiento(): Promise<{
  prospectos: ProspectoVista[];
  etiquetas: Etiqueta[];
  diasFrio: number;
  responsables: { id: string; nombre: string }[];
}> {
  const hoy = hoyStock();
  const [cfg, etqs, filas, acciones, usuarios] = await Promise.all([
    configSeguimiento(),
    etiquetas(),
    db
      .select({
        p: prospectos,
        responsable: perfiles.nombre,
        cDocTipo: clientes.docTipo,
        cDocNumero: clientes.docNumero,
        cCondIva: clientes.condicionIva,
        cDomCalle: clientes.domCalle,
      })
      .from(prospectos)
      .leftJoin(perfiles, eq(perfiles.id, prospectos.responsableId))
      .leftJoin(clientes, eq(clientes.id, prospectos.clienteId)),
    db
      .select({ a: prospectoAcciones, usuario: perfiles.nombre })
      .from(prospectoAcciones)
      .leftJoin(perfiles, eq(perfiles.id, prospectoAcciones.usuarioId)),
    db
      .select({ id: perfiles.id, nombre: perfiles.nombre })
      .from(perfiles)
      .where(eq(perfiles.activo, true))
      .orderBy(asc(perfiles.nombre)),
  ]);

  const clienteIds = filas.map((f) => f.p.clienteId).filter((x): x is string => !!x);
  const prospectoDeCliente = new Map(
    filas.filter((f) => f.p.clienteId).map((f) => [f.p.clienteId!, f.p.id]),
  );

  // Muestras y presentaciones: Tester / Presentación con el prospecto como destino,
  // más los del cliente después de convertido (D-96).
  const [muestras, ventas] = await Promise.all([
    db
      .select({
        movimientoId: movimientos.id,
        prospectoId: movimientos.prospectoId,
        clienteId: movimientos.clienteId,
        fecha: movimientos.fecha,
        tipo: movimientos.tipo,
        producto: productos.nombre,
        cantidad: movimientoItems.cantidad,
        costo: movimientoItems.costo,
      })
      .from(movimientos)
      .innerJoin(movimientoItems, eq(movimientoItems.movimientoId, movimientos.id))
      .innerJoin(productos, eq(productos.id, movimientoItems.productoId))
      .where(
        and(
          inArray(movimientos.tipo, ["tester", "presentacion"]),
          eq(movimientos.estado, "vigente"),
          clienteIds.length
            ? or(isNotNull(movimientos.prospectoId), inArray(movimientos.clienteId, clienteIds))
            : isNotNull(movimientos.prospectoId),
        ),
      ),
    clienteIds.length
      ? db
          .select({
            movimientoId: movimientos.id,
            clienteId: movimientos.clienteId,
            fecha: movimientos.fecha,
            detalle: sql<string>`string_agg(abs(${movimientoItems.cantidad})::text || ' × ' || ${productos.nombre}, ', ')`,
            neto: sql<string>`coalesce(sum(${movimientoItems.ingresoNeto}), 0)`,
          })
          .from(movimientos)
          .innerJoin(movimientoItems, eq(movimientoItems.movimientoId, movimientos.id))
          .innerJoin(productos, eq(productos.id, movimientoItems.productoId))
          .where(
            and(
              inArray(movimientos.tipo, ["venta", "venta_consignacion"]),
              eq(movimientos.estado, "vigente"),
              inArray(movimientos.clienteId, clienteIds),
            ),
          )
          .groupBy(movimientos.id, movimientos.clienteId, movimientos.fecha)
      : Promise.resolve([]),
  ]);

  const muestrasPor = new Map<string, MuestraVista[]>();
  for (const m of muestras) {
    const pid = m.prospectoId ?? (m.clienteId ? prospectoDeCliente.get(m.clienteId) : undefined);
    if (!pid) continue;
    const lista = muestrasPor.get(pid) ?? [];
    lista.push({
      movimientoId: m.movimientoId,
      fecha: m.fecha,
      tipo: m.tipo as "tester" | "presentacion",
      producto: m.producto,
      unidades: Math.abs(m.cantidad),
      costo: Number(m.costo),
    });
    muestrasPor.set(pid, lista);
  }
  const accionesPor = new Map<string, AccionVista[]>();
  for (const { a, usuario } of acciones) {
    const lista = accionesPor.get(a.prospectoId) ?? [];
    lista.push({
      id: a.id,
      tipo: a.tipo as TipoAccion,
      fecha: a.fecha,
      nota: a.nota,
      usuario,
      hecha: a.hecha,
    });
    accionesPor.set(a.prospectoId, lista);
  }

  const vistas = filas.map(({ p, responsable, ...c }): ProspectoVista => {
    const acs = (accionesPor.get(p.id) ?? []).sort((a, b) =>
      a.hecha === b.hecha
        ? a.hecha
          ? b.fecha.localeCompare(a.fecha)
          : a.fecha.localeCompare(b.fecha)
        : a.hecha
          ? 1
          : -1,
    );
    const proxima = acs.find((a) => !a.hecha) ?? null;
    const ultima = acs.find((a) => a.hecha) ?? null;
    const mus = (muestrasPor.get(p.id) ?? []).sort((a, b) => b.fecha.localeCompare(a.fecha));
    const ultimoContacto = ultima?.fecha ?? p.fechaAlta;
    return {
      id: p.id,
      nombre: p.nombre,
      tipo: p.tipo,
      contacto: p.contacto,
      telefono: p.telefono,
      mail: p.mail,
      instagram: p.instagram,
      direccion: p.direccion,
      provincia: p.provincia,
      localidad: p.localidad,
      canal: p.canal,
      responsableId: p.responsableId,
      responsable,
      notas: p.notas,
      etapa: p.etapa as Etapa,
      etiquetas: p.etiquetas ?? [],
      perdidoMotivo: p.perdidoMotivo,
      perdidoEn: p.perdidoEn,
      fechaAlta: p.fechaAlta,
      fechaPrimeraCompra: p.fechaPrimeraCompra,
      clienteId: p.clienteId,
      clienteIncompleto:
        !!p.clienteId &&
        datosIncompletos({
          docTipo: c.cDocTipo ?? "sin_doc",
          docNumero: c.cDocNumero,
          condicionIva: c.cCondIva ?? "consumidor_final",
          domCalle: c.cDomCalle,
        }),
      proxima,
      ultima,
      ultimoContacto,
      frio: esActivo(p.etapa) && diasEntre(ultimoContacto, hoy) > cfg.diasFrio,
      muestrasU: mus.reduce((a, m) => a + m.unidades, 0),
      muestrasCosto: Math.round(mus.reduce((a, m) => a + m.costo, 0) * 100) / 100,
      acciones: acs,
      muestras: mus,
      ventas: ventas
        .filter((v) => v.clienteId === p.clienteId)
        .map((v) => ({
          movimientoId: v.movimientoId,
          fecha: v.fecha,
          detalle: v.detalle,
          neto: Number(v.neto),
        }))
        .sort((a, b) => b.fecha.localeCompare(a.fecha)),
    };
  });
  vistas.sort(
    (a, b) =>
      (a.proxima?.fecha ?? "9999").localeCompare(b.proxima?.fecha ?? "9999") ||
      a.nombre.localeCompare(b.nombre, "es"),
  );
  return { prospectos: vistas, etiquetas: etqs, diasFrio: cfg.diasFrio, responsables: usuarios };
}

/** Avisos de Inicio (§5): acciones de hoy y vencidas por responsable, fríos, clientes incompletos. */
export async function alertasSeguimiento() {
  const hoy = hoyStock();
  const [{ prospectos: ps }, incompletos] = await Promise.all([
    seguimiento(),
    clientesIncompletos(),
  ]);
  const pendientes = ps
    .filter((p) => esActivo(p.etapa) && p.proxima && p.proxima.fecha <= hoy)
    .map((p) => ({
      prospectoId: p.id,
      prospecto: p.nombre,
      responsable: p.responsable ?? "Sin responsable",
      tipo: p.proxima!.tipo,
      fecha: p.proxima!.fecha,
      vencida: p.proxima!.fecha < hoy,
    }));
  const porResponsable = new Map<string, typeof pendientes>();
  for (const x of pendientes) {
    const l = porResponsable.get(x.responsable) ?? [];
    l.push(x);
    porResponsable.set(x.responsable, l);
  }
  return {
    porResponsable: [...porResponsable.entries()].map(([responsable, items]) => ({
      responsable,
      items: items.sort((a, b) => a.fecha.localeCompare(b.fecha)),
    })),
    frios: ps.filter((p) => p.frio).map((p) => ({ id: p.id, nombre: p.nombre })),
    incompletos,
  };
}

/** Clientes que vinieron del seguimiento y no se pueden facturar todavía (D-102). */
export async function clientesIncompletos() {
  const rows = await db
    .select({
      id: clientes.id,
      razonSocial: clientes.razonSocial,
      nombreFantasia: clientes.nombreFantasia,
      docTipo: clientes.docTipo,
      docNumero: clientes.docNumero,
      condicionIva: clientes.condicionIva,
      domCalle: clientes.domCalle,
    })
    .from(clientes)
    .innerJoin(prospectos, eq(prospectos.clienteId, clientes.id))
    .where(eq(clientes.activo, true));
  return rows
    .filter((r) => datosIncompletos(r))
    .map((r) => ({ id: r.id, nombre: nombreCliente(r) }));
}

/** ¿El cliente vino del seguimiento y le faltan datos para facturar? */
export async function clienteIncompleto(clienteId: string): Promise<boolean> {
  const [r] = await db
    .select({
      docTipo: clientes.docTipo,
      docNumero: clientes.docNumero,
      condicionIva: clientes.condicionIva,
      domCalle: clientes.domCalle,
    })
    .from(clientes)
    .innerJoin(prospectos, eq(prospectos.clienteId, clientes.id))
    .where(eq(clientes.id, clienteId))
    .limit(1);
  return !!r && datosIncompletos(r);
}

/** Prospectos activos para el destino de Tester / Presentación en Movimientos. */
export async function prospectosParaMovimientos() {
  return db
    .select({ id: prospectos.id, nombre: prospectos.nombre })
    .from(prospectos)
    .where(inArray(prospectos.etapa, ["PROSPECTO", "CONTACTADO", "MUESTRA", "PRESENTACION"]))
    .orderBy(asc(prospectos.nombre));
}

/** Ventas pendientes de facturar que se pueden vincular a una conversión (§7). */
export async function ventasVinculables() {
  return db
    .select({
      id: movimientos.id,
      fecha: movimientos.fecha,
      observaciones: movimientos.observaciones,
      cliente: clientes.razonSocial,
      neto: sql<string>`coalesce(sum(${movimientoItems.ingresoNeto}), 0)`,
    })
    .from(movimientos)
    .innerJoin(movimientoItems, eq(movimientoItems.movimientoId, movimientos.id))
    .leftJoin(clientes, eq(clientes.id, movimientos.clienteId))
    .where(
      and(
        inArray(movimientos.tipo, ["venta", "venta_consignacion"]),
        eq(movimientos.estado, "vigente"),
        eq(movimientos.estadoFacturacion, "pendiente"),
        sql`${movimientos.fecha} >= current_date - 90`,
      ),
    )
    .groupBy(movimientos.id, movimientos.fecha, movimientos.observaciones, clientes.razonSocial)
    .orderBy(sql`${movimientos.fecha} desc`);
}
