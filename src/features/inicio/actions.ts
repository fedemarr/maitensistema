"use server";

import { and, eq, lt } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db";
import { inicioVistos } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { hoyStock } from "@/features/stock/schema";

const vistoInput = z.object({
  tipo: z.string().min(1).max(60),
  clave: z.string().min(1).max(80),
  firma: z.string().max(500),
  visto: z.boolean(),
});

/**
 * Tilde "visto" de una línea de Inicio (D-107). Es una preferencia de vista de
 * cada usuario (no cambia ningún dato del negocio): no lleva auditoría ni
 * revalidación, la pantalla la actualiza al instante.
 */
export async function marcarVistoInicio(
  raw: z.input<typeof vistoInput>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await requireUser();
  const p = vistoInput.safeParse(raw);
  if (!p.success) return { ok: false, error: "Datos inválidos." };
  const { tipo, clave, firma, visto } = p.data;
  const hoy = hoyStock();
  if (visto)
    await db
      .insert(inicioVistos)
      .values({ usuarioId: user.id, tipoLinea: tipo, clave, firma, fecha: hoy })
      .onConflictDoUpdate({
        target: [inicioVistos.usuarioId, inicioVistos.tipoLinea, inicioVistos.clave],
        set: { firma, fecha: hoy, createdAt: new Date() },
      });
  else
    await db
      .delete(inicioVistos)
      .where(
        and(eq(inicioVistos.usuarioId, user.id), eq(inicioVistos.tipoLinea, tipo), eq(inicioVistos.clave, clave)),
      );
  // Los tildes de días anteriores ya no valen (caducan a la medianoche): limpieza.
  await db.delete(inicioVistos).where(and(eq(inicioVistos.usuarioId, user.id), lt(inicioVistos.fecha, hoy)));
  return { ok: true };
}
