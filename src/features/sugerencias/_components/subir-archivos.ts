"use client";

import { createClient } from "@/lib/supabase/client";

import { confirmarSubidas, prepararSubidas } from "../actions";
import { BUCKET, validarArchivo } from "../schema";

/**
 * Sube archivos a un reporte: pide URLs firmadas, sube directo del navegador
 * a Storage y confirma. Devuelve cuántos quedaron o lanza con el motivo.
 */
export async function subirArchivos(sugerenciaId: string, files: File[]): Promise<number> {
  if (files.length === 0) return 0;
  const metas = files.map((f) => ({
    nombre: f.name,
    tamano: f.size,
    tipoMime: f.type || null,
  }));
  for (const m of metas) {
    const err = validarArchivo(m);
    if (err) throw new Error(err);
  }

  const prep = await prepararSubidas(sugerenciaId, metas);
  if (!prep.ok) throw new Error(prep.error);

  const storage = createClient().storage.from(BUCKET);
  const subidos: (typeof metas[number] & { path: string })[] = [];
  const fallidos: string[] = [];
  await Promise.all(
    prep.subidas.map(async (s, i) => {
      const { error } = await storage.uploadToSignedUrl(s.path, s.token, files[i], {
        contentType: files[i].type || undefined,
      });
      if (error) fallidos.push(files[i].name);
      else subidos.push({ ...metas[i], path: s.path });
    }),
  );

  if (subidos.length > 0) {
    const conf = await confirmarSubidas(sugerenciaId, subidos);
    if (!conf.ok) throw new Error(conf.error);
  }
  if (fallidos.length > 0) {
    throw new Error(`No se pudieron subir: ${fallidos.join(", ")}.`);
  }
  return subidos.length;
}

