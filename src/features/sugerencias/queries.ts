import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { db } from "@/db";
import {
  perfiles,
  sugerenciaArchivos,
  sugerenciaComentarios,
  sugerenciaLecturas,
  sugerencias,
} from "@/db/schema";
import type { Rol } from "@/lib/auth";

const creador = alias(perfiles, "creador");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Un id mal formado en la URL no debe llegar a Postgres (tira 500). */
export const esUuid = (id: string) => UUID.test(id);

/** ¿Hay novedad para el usuario? Actividad de otro, posterior a su última
 * lectura, en un reporte que le concierne (lo cargó, comentó, o es admin). */
function condNovedad(usuarioId: string, rol: Rol) {
  return sql`(
    ${sugerencias.ultimaActividadPor} is distinct from ${usuarioId}
    and not exists (
      select 1 from ${sugerenciaLecturas} l
      where l.sugerencia_id = ${sugerencias.id}
        and l.usuario_id = ${usuarioId}
        and l.visto_en >= ${sugerencias.ultimaActividadEn}
    )
    and (
      ${rol === "admin" ? sql`true` : sql`false`}
      or ${sugerencias.creadoPor} = ${usuarioId}
      or exists (
        select 1 from ${sugerenciaComentarios} c
        where c.sugerencia_id = ${sugerencias.id} and c.usuario_id = ${usuarioId}
      )
    )
  )`;
}

export type SugerenciaListItem = {
  id: string;
  numero: number;
  tipo: string;
  modulo: string;
  prioridad: string;
  titulo: string;
  descripcion: string;
  estado: string;
  createdAt: Date;
  creadoPorNombre: string | null;
  ultimoComentario: { texto: string; autor: string | null; fecha: string } | null;
  archivos: number;
  novedad: boolean;
};

/** Lista completa (las socias ven todos, D-43). Tope de 500. */
export async function listSugerencias(
  usuarioId: string,
  rol: Rol,
): Promise<SugerenciaListItem[]> {
  const rows = await db
    .select({
      id: sugerencias.id,
      numero: sugerencias.numero,
      tipo: sugerencias.tipo,
      modulo: sugerencias.modulo,
      prioridad: sugerencias.prioridad,
      titulo: sugerencias.titulo,
      descripcion: sugerencias.descripcion,
      estado: sugerencias.estado,
      createdAt: sugerencias.createdAt,
      creadoPorNombre: creador.nombre,
      ultimoComentario: sql<SugerenciaListItem["ultimoComentario"]>`(
        select json_build_object('texto', c.texto, 'autor', p.nombre, 'fecha', c.created_at)
        from ${sugerenciaComentarios} c
        left join ${perfiles} p on p.id = c.usuario_id
        where c.sugerencia_id = ${sugerencias.id}
        order by c.created_at desc
        limit 1
      )`,
      archivos: sql<number>`(
        select count(*)::int from ${sugerenciaArchivos} a
        where a.sugerencia_id = ${sugerencias.id}
      )`,
      novedad: sql<boolean>`${condNovedad(usuarioId, rol)}`,
    })
    .from(sugerencias)
    .leftJoin(creador, eq(creador.id, sugerencias.creadoPor))
    .orderBy(desc(sugerencias.createdAt))
    .limit(500);

  return rows;
}

export type SugerenciaDetalle = NonNullable<Awaited<ReturnType<typeof getSugerencia>>>;

export async function getSugerencia(id: string) {
  if (!esUuid(id)) return null;
  const [row] = await db
    .select({
      id: sugerencias.id,
      numero: sugerencias.numero,
      tipo: sugerencias.tipo,
      modulo: sugerencias.modulo,
      prioridad: sugerencias.prioridad,
      titulo: sugerencias.titulo,
      descripcion: sugerencias.descripcion,
      estado: sugerencias.estado,
      creadoPor: sugerencias.creadoPor,
      creadoPorNombre: creador.nombre,
      createdAt: sugerencias.createdAt,
      resueltoEn: sugerencias.resueltoEn,
      resueltoNota: sugerencias.resueltoNota,
    })
    .from(sugerencias)
    .leftJoin(creador, eq(creador.id, sugerencias.creadoPor))
    .where(eq(sugerencias.id, id));
  if (!row) return null;

  const [comentarios, archivos] = await Promise.all([
    db
      .select({
        id: sugerenciaComentarios.id,
        texto: sugerenciaComentarios.texto,
        estadoAnterior: sugerenciaComentarios.estadoAnterior,
        estadoNuevo: sugerenciaComentarios.estadoNuevo,
        prioridadAnterior: sugerenciaComentarios.prioridadAnterior,
        prioridadNueva: sugerenciaComentarios.prioridadNueva,
        createdAt: sugerenciaComentarios.createdAt,
        autor: perfiles.nombre,
      })
      .from(sugerenciaComentarios)
      .leftJoin(perfiles, eq(perfiles.id, sugerenciaComentarios.usuarioId))
      .where(eq(sugerenciaComentarios.sugerenciaId, id))
      .orderBy(asc(sugerenciaComentarios.createdAt)),
    db
      .select({
        id: sugerenciaArchivos.id,
        nombre: sugerenciaArchivos.nombre,
        tamano: sugerenciaArchivos.tamano,
        createdAt: sugerenciaArchivos.createdAt,
        subidoPor: perfiles.nombre,
      })
      .from(sugerenciaArchivos)
      .leftJoin(perfiles, eq(perfiles.id, sugerenciaArchivos.subidoPor))
      .where(eq(sugerenciaArchivos.sugerenciaId, id))
      .orderBy(asc(sugerenciaArchivos.createdAt)),
  ]);

  return { ...row, comentarios, archivos };
}

export async function getArchivo(id: string) {
  if (!esUuid(id)) return null;
  const [row] = await db
    .select({
      path: sugerenciaArchivos.path,
      nombre: sugerenciaArchivos.nombre,
    })
    .from(sugerenciaArchivos)
    .where(eq(sugerenciaArchivos.id, id));
  return row ?? null;
}

export type Novedad = {
  id: string;
  numero: number;
  titulo: string;
  estado: string;
  prioridad: string;
  ultimaActividadEn: Date;
};

/** Campanita: reportes con novedades para el usuario (máx. 15). */
export async function novedadesDe(
  usuarioId: string,
  rol: Rol,
): Promise<Novedad[]> {
  return db
    .select({
      id: sugerencias.id,
      numero: sugerencias.numero,
      titulo: sugerencias.titulo,
      estado: sugerencias.estado,
      prioridad: sugerencias.prioridad,
      ultimaActividadEn: sugerencias.ultimaActividadEn,
    })
    .from(sugerencias)
    .where(and(condNovedad(usuarioId, rol)))
    .orderBy(desc(sugerencias.ultimaActividadEn))
    .limit(15);
}

/* ── Destinatarios de avisos ──────────────────────────────── */

/** Email de un usuario (vive en auth.users, no en perfiles). */
export async function emailDeUsuario(usuarioId: string): Promise<string | null> {
  const rows = await db.execute<{ email: string | null }>(
    sql`select email from auth.users where id = ${usuarioId}`,
  );
  return rows[0]?.email ?? null;
}

/** Quién recibe el aviso de reporte nuevo: SUGERENCIAS_AVISO_MAIL (lista
 * separada por coma) o, si no está, todos los admins activos. */
export async function emailsAvisoNuevo(): Promise<string[]> {
  const env = process.env.SUGERENCIAS_AVISO_MAIL;
  if (env) {
    return env
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const rows = await db.execute<{ email: string | null }>(sql`
    select u.email from auth.users u
    join ${perfiles} p on p.id = u.id
    where p.rol = 'admin' and p.activo
  `);
  return rows.map((r) => r.email).filter((e): e is string => !!e);
}
