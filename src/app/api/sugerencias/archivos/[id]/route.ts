import { NextResponse } from "next/server";

import { getArchivo } from "@/features/sugerencias/queries";
import { BUCKET } from "@/features/sugerencias/schema";
import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Descarga de un adjunto: firma una URL de 60 s y redirige. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  await requireUser();
  const { id } = await params;

  const a = await getArchivo(id);
  if (!a) return new NextResponse("Archivo no encontrado.", { status: 404 });

  const { data, error } = await createAdminClient()
    .storage.from(BUCKET)
    .createSignedUrl(a.path, 60, { download: a.nombre });
  if (error || !data) {
    return new NextResponse("No se pudo generar el enlace de descarga.", { status: 500 });
  }
  return NextResponse.redirect(data.signedUrl);
}
