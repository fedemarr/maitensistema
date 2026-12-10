import { getSessionUser } from "@/lib/auth";
import { pdfDocumento } from "@/features/tesoreria/lib/pdf";
export async function GET(
  _r: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await getSessionUser()))
    return new Response("Sin sesión", { status: 401 });
  const { id } = await params;
  if (!/^[\da-f-]{36}$/i.test(id))
    return new Response("ID inválido", { status: 400 });
  const pdf = await pdfDocumento(id);
  if (!pdf) return new Response("No encontrado", { status: 404 });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="tesoreria-${id}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
