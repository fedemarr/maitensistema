import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { BUCKET_FACTURAS } from "../schema";
import type { FacturaCompleta } from "../queries";
import { pdfFactura } from "./pdf";

/**
 * PDF de un comprobante: el del sistema se arma con los datos del CAE; el de una
 * factura externa es el que adjuntó Nati (adenda v1.5 §3.3). Una externa sin PDF
 * devuelve null — no se inventa un comprobante que ARCA no emitió desde acá.
 */
export async function pdfDeComprobante(f: FacturaCompleta): Promise<Buffer | null> {
  if (f.origen !== "externa") return pdfFactura(f);
  if (!f.pdfPath) return null;
  const { data, error } = await createAdminClient().storage.from(BUCKET_FACTURAS).download(f.pdfPath);
  if (error || !data) throw new Error(`No se pudo leer el PDF adjunto: ${error?.message ?? "sin datos"}`);
  return Buffer.from(await data.arrayBuffer());
}
