import { getSessionUser } from "@/lib/auth";
import { libroIva } from "@/features/finanzas/iva";
export async function GET(req: Request) {
  if (!(await getSessionUser()))
    return new Response("Sin sesión", { status: 401 });
  const mes = new URL(req.url).searchParams.get("mes") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes))
    return new Response("Período inválido", { status: 400 });
  const r = await libroIva(mes),
    escape = (v: unknown) =>
      '"' +
      String(v ?? "")
        .replace(/^[=+@-]/, "'")
        .replaceAll('"', '""') +
      '"';
  const rows = [
    [
      "Libro",
      "Fecha",
      "Tercero",
      "Documento",
      "Comprobante",
      "Neto",
      "IVA",
      "Total",
    ],
    ...r.ventas.map((f) => [
      "Ventas",
      f.fecha,
      f.tercero,
      f.documento,
      f.comprobante,
      f.neto.replace(".", ","),
      f.iva.replace(".", ","),
      f.total.replace(".", ","),
    ]),
    ...r.compras.map((f) => [
      "Compras",
      f.fecha,
      f.tercero,
      f.documento,
      f.comprobante,
      f.neto.replace(".", ","),
      f.iva.replace(".", ","),
      f.total.replace(".", ","),
    ]),
  ];
  return new Response(
    "\uFEFF" + rows.map((r) => r.map(escape).join(";")).join("\r\n"),
    {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="IVA-${mes}.csv"`,
        "Cache-Control": "private, no-store",
      },
    },
  );
}
