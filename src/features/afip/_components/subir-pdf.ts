"use client";

import { createClient } from "@/lib/supabase/client";

import { prepararPdfExterna } from "../actions";
import { BUCKET_FACTURAS, validarPdf } from "../schema";

/** Sube el PDF de una factura externa directo a Storage (URL firmada). Devuelve la ruta. */
export async function subirPdfExterna(file: File): Promise<string> {
  const meta = { nombre: file.name, tamano: file.size, tipoMime: file.type || null };
  const err = validarPdf(meta);
  if (err) throw new Error(err);
  const prep = await prepararPdfExterna(meta);
  if (!prep.ok) throw new Error(prep.error);
  const { error } = await createClient()
    .storage.from(BUCKET_FACTURAS)
    .uploadToSignedUrl(prep.path, prep.token, file, { contentType: "application/pdf" });
  if (error) throw new Error(`No se pudo subir el PDF: ${error.message}`);
  return prep.path;
}
