import "server-only";

import { db } from "@/db";
import { sugerenciaLecturas } from "@/db/schema";

export { BUCKET } from "../schema";

/** Registra que el usuario vio el reporte (apaga la campanita). No lanza. */
export async function marcarVisto(sugerenciaId: string, usuarioId: string) {
  // Reloj del server de la app, el mismo que escribe ultima_actividad_en.
  const ahora = new Date();
  try {
    await db
      .insert(sugerenciaLecturas)
      .values({ sugerenciaId, usuarioId, vistoEn: ahora })
      .onConflictDoUpdate({
        target: [sugerenciaLecturas.sugerenciaId, sugerenciaLecturas.usuarioId],
        set: { vistoEn: ahora },
      });
  } catch (e) {
    console.error("No se pudo marcar el reporte como visto:", e);
  }
}
