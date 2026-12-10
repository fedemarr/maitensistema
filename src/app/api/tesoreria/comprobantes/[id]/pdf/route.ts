import { getSessionUser } from "@/lib/auth";
import { db } from "@/db";
import { comprobantesProveedor } from "@/db/schema";
import { eq } from "drizzle-orm";
import { createAdminClient } from "@/lib/supabase/admin";
export async function GET(
  _r: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await getSessionUser()))
    return new Response("Sin sesión", { status: 401 });
  const { id } = await params;
  const c = await db.query.comprobantesProveedor.findFirst({
    where: eq(comprobantesProveedor.id, id),
  });
  if (!c?.pdfPath) return new Response("Sin PDF", { status: 404 });
  const { data, error } = await createAdminClient()
    .storage.from("comprobantes-proveedor")
    .download(c.pdfPath);
  if (error || !data) return new Response("PDF no disponible", { status: 404 });
  return new Response(await data.arrayBuffer(), {
    headers: {
      "Content-Type": "application/pdf",
      "Cache-Control": "private, no-store",
    },
  });
}
