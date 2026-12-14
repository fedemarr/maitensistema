import { z } from "zod";

import { pdfRemito } from "@/features/consignaciones/lib/remito-pdf";
import { remitoCompleto } from "@/features/consignaciones/queries";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const u = await getSessionUser();
  if (!u) return new Response("No autorizado", { status: 401 });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return new Response("No encontrado", { status: 404 });
  const r = await remitoCompleto(id);
  if (!r) return new Response("No encontrado", { status: 404 });
  const pdf = await pdfRemito(r);
  const descarga = new URL(request.url).searchParams.has("descargar");
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${descarga ? "attachment" : "inline"}; filename="remito-${r.numeroTexto}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
