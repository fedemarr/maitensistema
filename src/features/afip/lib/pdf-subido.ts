import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import { BUCKET_FACTURAS } from "../schema";

export const pdfPathValido = (p: string) =>
  /^\d{4}-\d{2}\/[0-9a-f-]{36}\.pdf$/.test(p);

/** Verifica que el PDF quedó de verdad en el bucket (no confía en la ruta que manda el cliente). */
export async function pdfEnBucket(path: string | null | undefined): Promise<boolean> {
  if (!path || !pdfPathValido(path)) return false;
  const [carpeta, archivo] = path.split("/");
  const { data } = await createAdminClient()
    .storage.from(BUCKET_FACTURAS)
    .list(carpeta, { search: archivo, limit: 1 });
  return Boolean(data?.some((o) => o.name === archivo));
}
