"use server";

import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";

import { db } from "@/db";
import {
  sugerenciaArchivos,
  sugerenciaComentarios,
  sugerencias,
} from "@/db/schema";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole, type Rol } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteUrl } from "@/lib/url";

import { avisarNovedad, avisarNuevo } from "./lib/avisos";
import { BUCKET, marcarVisto } from "./lib/server";
import {
  emailDeUsuario,
  emailsAvisoNuevo,
  esUuid,
} from "./queries";
import {
  archivoMeta,
  cambioEstadoInput,
  comentarioInput,
  extension,
  sugerenciaInput,
  validarArchivo,
  type ArchivoMeta,
  type CambioEstadoInput,
  type Estado,
  type SugerenciaInput,
} from "./schema";

/** Todos los usuarios cargan y comentan (adenda v1.6 §3.7). */
const TODOS: Rol[] = ["admin", "ventas", "lectura"];
/** Estado y prioridad: Fede y Lautaro, que son admin. */
const GESTION: Rol[] = ["admin"];

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const primerError = (e: z.ZodError) => e.issues[0]?.message ?? "Datos inválidos.";

function revalidar(id?: string) {
  revalidatePath("/sugerencias");
  if (id) revalidatePath(`/sugerencias/${id}`);
}

async function urlReporte(id: string) {
  return `${await siteUrl()}/sugerencias/${id}`;
}

/* ── Alta ──────────────────────────────────────────────────── */

export async function crearSugerencia(
  input: SugerenciaInput,
): Promise<Result<{ id: string; numero: number }>> {
  const user = await requireRole(TODOS);
  const parsed = sugerenciaInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: primerError(parsed.error) };
  const d = parsed.data;

  const [row] = await db
    .insert(sugerencias)
    .values({
      ...d,
      estado: "nuevo",
      creadoPor: user.id,
      ultimaActividadPor: user.id,
    })
    .returning({ id: sugerencias.id, numero: sugerencias.numero });

  await registrarAuditoria({
    actorId: user.id,
    accion: "crear",
    entidad: "sugerencia",
    entidadId: row.id,
    datos: { numero: row.numero, tipo: d.tipo, modulo: d.modulo, titulo: d.titulo },
  });

  const url = await urlReporte(row.id);
  after(async () => {
    await marcarVisto(row.id, user.id);
    await avisarNuevo({
      to: await emailsAvisoNuevo(),
      url,
      numero: row.numero,
      ...d,
      autor: user.nombre,
    });
  });

  revalidar();
  return { ok: true, id: row.id, numero: row.numero };
}

/* ── Comentarios y estado ──────────────────────────────────── */

async function cargar(id: string) {
  if (!esUuid(id)) return undefined;
  return db.query.sugerencias.findFirst({ where: eq(sugerencias.id, id) });
}

/** Mail a quien lo cargó, si no es quien está actuando. */
function avisarAlCreador(
  s: { id: string; numero: number; titulo: string; creadoPor: string | null },
  actor: { id: string; nombre: string },
  texto: string,
  url: string,
  estadoNuevo?: Estado | null,
) {
  if (!s.creadoPor || s.creadoPor === actor.id) return;
  const creadoPor = s.creadoPor;
  after(async () => {
    const email = await emailDeUsuario(creadoPor);
    if (!email) return;
    await avisarNovedad({
      to: [email],
      url,
      numero: s.numero,
      titulo: s.titulo,
      autor: actor.nombre,
      texto,
      estadoNuevo,
    });
  });
}

export async function comentarSugerencia(id: string, texto: string): Promise<Result> {
  const user = await requireRole(TODOS);
  const parsed = comentarioInput.safeParse({ texto });
  if (!parsed.success) return { ok: false, error: primerError(parsed.error) };

  const s = await cargar(id);
  if (!s) return { ok: false, error: "El reporte no existe." };

  const ahora = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(sugerenciaComentarios).values({
      sugerenciaId: id,
      usuarioId: user.id,
      texto: parsed.data.texto,
      createdAt: ahora,
    });
    await tx
      .update(sugerencias)
      .set({ ultimaActividadEn: ahora, ultimaActividadPor: user.id })
      .where(eq(sugerencias.id, id));
  });

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "sugerencia",
    entidadId: id,
    datos: { comentario: true },
  });

  avisarAlCreador(s, user, parsed.data.texto, await urlReporte(id));
  after(() => marcarVisto(id, user.id));
  revalidar(id);
  return { ok: true };
}

/** Cambio de estado y/o prioridad, siempre con comentario (D-42). */
export async function cambiarEstadoSugerencia(
  id: string,
  input: CambioEstadoInput,
): Promise<Result> {
  const user = await requireRole(GESTION);
  const parsed = cambioEstadoInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: primerError(parsed.error) };
  const d = parsed.data;

  const s = await cargar(id);
  if (!s) return { ok: false, error: "El reporte no existe." };

  const cambiaEstado = d.estado !== s.estado;
  const cambiaPrioridad = d.prioridad !== s.prioridad;
  if (!cambiaEstado && !cambiaPrioridad) {
    return { ok: false, error: "No cambiaste ni el estado ni la prioridad. Para opinar, usá Comentar." };
  }

  await aplicarCambio(id, s, user.id, {
    estado: d.estado,
    prioridad: d.prioridad,
    texto: d.texto,
  });

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "sugerencia",
    entidadId: id,
    datos: {
      ...(cambiaEstado ? { estado: [s.estado, d.estado] } : {}),
      ...(cambiaPrioridad ? { prioridad: [s.prioridad, d.prioridad] } : {}),
    },
  });

  avisarAlCreador(s, user, d.texto, await urlReporte(id), cambiaEstado ? d.estado : null);
  after(() => marcarVisto(id, user.id));
  revalidar(id);
  return { ok: true };
}

/** Quien lo cargó reabre un Resuelto si el problema sigue (vuelve a En análisis). */
export async function reabrirSugerencia(id: string, texto: string): Promise<Result> {
  const user = await requireRole(TODOS);
  const parsed = comentarioInput.safeParse({ texto });
  if (!parsed.success) {
    return { ok: false, error: "Contá por qué lo reabrís (qué sigue pasando)." };
  }

  const s = await cargar(id);
  if (!s) return { ok: false, error: "El reporte no existe." };
  if (s.estado !== "resuelto") return { ok: false, error: "Solo se reabre un reporte Resuelto." };
  if (s.creadoPor !== user.id && user.rol !== "admin") {
    return { ok: false, error: "Solo quien lo cargó puede reabrirlo." };
  }

  await aplicarCambio(id, s, user.id, {
    estado: "en_analisis",
    prioridad: s.prioridad,
    texto: parsed.data.texto,
  });

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "sugerencia",
    entidadId: id,
    datos: { reabierto: true },
  });

  // Reabrir le interesa a quien lo resuelve: va al mismo destino que un alta.
  const url = await urlReporte(id);
  after(async () => {
    await avisarNovedad({
      to: await emailsAvisoNuevo(),
      url,
      numero: s.numero,
      titulo: s.titulo,
      autor: user.nombre,
      texto: parsed.data.texto,
      estadoNuevo: "en_analisis",
    });
    await marcarVisto(id, user.id);
  });
  revalidar(id);
  return { ok: true };
}

async function aplicarCambio(
  id: string,
  s: { estado: string; prioridad: string },
  usuarioId: string,
  d: { estado: string; prioridad: string; texto: string },
) {
  const ahora = new Date();
  const cambiaEstado = d.estado !== s.estado;
  const cambiaPrioridad = d.prioridad !== s.prioridad;

  await db.transaction(async (tx) => {
    await tx.insert(sugerenciaComentarios).values({
      sugerenciaId: id,
      usuarioId,
      texto: d.texto,
      estadoAnterior: cambiaEstado ? s.estado : null,
      estadoNuevo: cambiaEstado ? d.estado : null,
      prioridadAnterior: cambiaPrioridad ? s.prioridad : null,
      prioridadNueva: cambiaPrioridad ? d.prioridad : null,
      createdAt: ahora,
    });
    await tx
      .update(sugerencias)
      .set({
        estado: d.estado,
        prioridad: d.prioridad,
        ultimaActividadEn: ahora,
        ultimaActividadPor: usuarioId,
        ...(cambiaEstado
          ? d.estado === "resuelto"
            ? { resueltoEn: ahora, resueltoNota: d.texto }
            : { resueltoEn: null, resueltoNota: null }
          : {}),
      })
      .where(eq(sugerencias.id, id));
  });
}

/* ── Adjuntos ──────────────────────────────────────────────────
 * Las Server Actions tienen tope de 1 MB de body y los adjuntos van hasta
 * 10 MB: el navegador sube directo a Storage con una URL firmada que arma
 * el server (service_role), y después se confirma acá.
 * ───────────────────────────────────────────────────────────── */

export type SubidaPreparada = { path: string; token: string };

export async function prepararSubidas(
  id: string,
  archivos: ArchivoMeta[],
): Promise<Result<{ subidas: SubidaPreparada[] }>> {
  await requireRole(TODOS);
  const parsed = z.array(archivoMeta).min(1).max(20).safeParse(archivos);
  if (!parsed.success) return { ok: false, error: "Lista de archivos inválida." };
  for (const a of parsed.data) {
    const err = validarArchivo(a);
    if (err) return { ok: false, error: err };
  }
  if (!(await cargar(id))) return { ok: false, error: "El reporte no existe." };

  const storage = createAdminClient().storage.from(BUCKET);
  const subidas: SubidaPreparada[] = [];
  for (const a of parsed.data) {
    const path = `${id}/${randomUUID()}.${extension(a.nombre)}`;
    const { data, error } = await storage.createSignedUploadUrl(path);
    if (error || !data) {
      return { ok: false, error: `No se pudo preparar la subida: ${error?.message ?? "sin datos"}` };
    }
    subidas.push({ path, token: data.token });
  }
  return { ok: true, subidas };
}

export async function confirmarSubidas(
  id: string,
  archivos: (ArchivoMeta & { path: string })[],
): Promise<Result<{ cantidad: number }>> {
  const user = await requireRole(TODOS);
  const parsed = z
    .array(archivoMeta.extend({ path: z.string() }))
    .min(1)
    .max(20)
    .safeParse(archivos);
  if (!parsed.success) return { ok: false, error: "Lista de archivos inválida." };
  if (parsed.data.some((a) => !a.path.startsWith(`${id}/`) || a.path.includes(".."))) {
    return { ok: false, error: "Ruta de archivo inválida." };
  }

  // Solo se registran los que de verdad quedaron en el bucket.
  const { data: enBucket, error } = await createAdminClient()
    .storage.from(BUCKET)
    .list(id, { limit: 1000 });
  if (error) return { ok: false, error: `No se pudo verificar la subida: ${error.message}` };
  const presentes = new Set((enBucket ?? []).map((o) => `${id}/${o.name}`));
  const validos = parsed.data.filter((a) => presentes.has(a.path));
  if (validos.length === 0) return { ok: false, error: "No se encontró ningún archivo subido." };

  const ahora = new Date();
  await db.transaction(async (tx) => {
    await tx
      .insert(sugerenciaArchivos)
      .values(
        validos.map((a) => ({
          sugerenciaId: id,
          nombre: a.nombre,
          path: a.path,
          tipoMime: a.tipoMime,
          tamano: a.tamano,
          subidoPor: user.id,
          createdAt: ahora,
        })),
      )
      .onConflictDoNothing({ target: sugerenciaArchivos.path });
    await tx
      .update(sugerencias)
      .set({ ultimaActividadEn: ahora, ultimaActividadPor: user.id })
      .where(eq(sugerencias.id, id));
  });

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "sugerencia",
    entidadId: id,
    datos: { adjuntos: validos.map((a) => a.nombre) },
  });

  after(() => marcarVisto(id, user.id));
  revalidar(id);
  return { ok: true, cantidad: validos.length };
}

