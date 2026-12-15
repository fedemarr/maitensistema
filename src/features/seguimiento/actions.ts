"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { db } from "@/db";
import {
  configuracionSeguimiento,
  etiquetasSeguimiento,
  prospectoAcciones,
  prospectos,
} from "@/db/schema";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";

import {
  cambiarEtapaComo,
  convertirComo,
  crearProspectoComo,
  duplicados,
  marcarHechaComo,
  type Duplicado,
} from "./lib/ops";
import {
  accionInput,
  configSeguimientoInput,
  prospectoInput,
  TIPO_ACCION_LABEL,
  type AccionInput,
  type AltaProspectoInput,
  type CambioEtapaInput,
  type ConfigSeguimientoInput,
  type ConversionInput,
  type HechaInput,
  type ProspectoInput,
} from "./schema";

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const error = (e: { issues: { message: string }[] }) => e.issues[0]?.message ?? "Datos inválidos.";
const revalidar = () => {
  revalidatePath("/seguimiento");
  revalidatePath("/");
};

export async function buscarDuplicados(nombre: string, instagram?: string | null): Promise<Duplicado[]> {
  await requireRole(["admin", "ventas"]);
  return duplicados(String(nombre ?? "").slice(0, 160), instagram ? String(instagram).slice(0, 80) : null);
}

export async function crearProspecto(
  raw: AltaProspectoInput,
): Promise<{ ok: true; id: string } | { ok: false; error: string; duplicados?: Duplicado[] }> {
  const user = await requireRole(["admin", "ventas"]);
  const r = await crearProspectoComo(raw, user.id);
  if (!r.ok) return r;
  await registrarAuditoria({
    actorId: user.id,
    accion: "crear",
    entidad: "prospecto",
    entidadId: r.id,
    datos: { nombre: raw.nombre, etapa: raw.etapa },
  });
  revalidar();
  return r;
}

export async function editarProspecto(id: string, raw: ProspectoInput): Promise<Resultado> {
  const user = await requireRole(["admin", "ventas"]);
  if (!UUID.test(id)) return { ok: false, error: "Prospecto inválido." };
  const p = prospectoInput.safeParse(raw);
  if (!p.success) return { ok: false, error: error(p.error) };
  const d = p.data;
  const r = await db
    .update(prospectos)
    .set({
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
      responsableId: d.responsableId ?? null,
      notas: d.notas ?? null,
      etiquetas: d.etiquetas,
    })
    .where(eq(prospectos.id, id))
    .returning({ id: prospectos.id });
  if (!r.length) return { ok: false, error: "No se encontró el prospecto." };
  await registrarAuditoria({ actorId: user.id, accion: "editar", entidad: "prospecto", entidadId: id, datos: d });
  revalidar();
  return { ok: true };
}

export async function cambiarEtapa(raw: CambioEtapaInput): Promise<Resultado> {
  const user = await requireRole(["admin", "ventas"]);
  const r = await cambiarEtapaComo(raw, user.id);
  if (!r.ok) return r;
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "prospecto",
    entidadId: raw.prospectoId,
    datos: { etapa: { desde: r.desde, hasta: raw.etapa }, motivo: raw.motivo ?? null },
  });
  revalidar();
  return { ok: true };
}

export async function nuevaAccion(raw: AccionInput): Promise<Resultado> {
  const user = await requireRole(["admin", "ventas"]);
  const p = accionInput.safeParse(raw);
  if (!p.success) return { ok: false, error: error(p.error) };
  const d = p.data;
  const pr = await db.query.prospectos.findFirst({
    where: eq(prospectos.id, d.prospectoId),
    columns: { id: true },
  });
  if (!pr) return { ok: false, error: "No se encontró el prospecto." };
  const [a] = await db
    .insert(prospectoAcciones)
    .values({
      prospectoId: d.prospectoId,
      tipo: d.tipo,
      fecha: d.fecha,
      nota: d.nota ?? null,
      usuarioId: user.id,
      hecha: d.hecha,
      hechaEn: d.hecha ? new Date() : null,
    })
    .returning({ id: prospectoAcciones.id });
  await registrarAuditoria({
    actorId: user.id,
    accion: "crear",
    entidad: "prospecto_accion",
    entidadId: a.id,
    datos: { prospectoId: d.prospectoId, tipo: TIPO_ACCION_LABEL[d.tipo], hecha: d.hecha },
  });
  revalidar();
  return { ok: true };
}

export async function marcarHecha(raw: HechaInput): Promise<Resultado> {
  const user = await requireRole(["admin", "ventas"]);
  const r = await marcarHechaComo(raw, user.id);
  if (!r.ok) return r;
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "prospecto_accion",
    entidadId: raw.accionId,
    datos: { hecha: true, proxima: raw.proxima ?? null },
  });
  revalidar();
  return { ok: true };
}

export async function convertirEnCliente(
  raw: ConversionInput,
): Promise<Resultado<{ clienteId: string; siguiente: string | null }>> {
  const user = await requireRole(["admin", "ventas"]);
  const r = await convertirComo(raw, user.id);
  if (!r.ok) return r;
  await registrarAuditoria({
    actorId: user.id,
    accion: "crear",
    entidad: "cliente",
    entidadId: r.clienteId,
    datos: { desdeProspecto: raw.prospectoId, camino: raw.camino, movimientoId: raw.movimientoId ?? null },
  });
  revalidar();
  revalidatePath("/clientes");
  revalidatePath("/movimientos");
  return r;
}

export async function guardarConfigSeguimiento(raw: ConfigSeguimientoInput): Promise<Resultado> {
  const user = await requireRole(["admin", "ventas"]);
  const p = configSeguimientoInput.safeParse(raw);
  if (!p.success) return { ok: false, error: error(p.error) };
  await db.transaction(async (tx) => {
    await tx
      .insert(configuracionSeguimiento)
      .values({ id: 1, diasFrio: p.data.diasFrio })
      .onConflictDoUpdate({ target: configuracionSeguimiento.id, set: { diasFrio: p.data.diasFrio } });
    // Las etiquetas se renombran, nunca se borran: el color queda fijo.
    for (const e of p.data.etiquetas)
      await tx.update(etiquetasSeguimiento).set({ nombre: e.nombre }).where(eq(etiquetasSeguimiento.id, e.id));
  });
  await registrarAuditoria({ actorId: user.id, accion: "editar", entidad: "configuracion_seguimiento", datos: p.data });
  revalidar();
  return { ok: true };
}
