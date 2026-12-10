import { NextResponse } from "next/server";
import { getSessionUser, puedeEscribir } from "@/lib/auth";
import { db } from "@/db";
import { clientes, facturas } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { importesNc } from "@/features/facturacion/calculos";
import { emitirInput } from "@/features/facturacion/schema";
import { importesComprobante } from "@/features/afip/importes";
import { pdfFactura } from "@/features/afip/lib/pdf";
import { domicilioFiscal } from "@/features/clientes/schema";
export async function POST(req: Request) {
  const u = await getSessionUser();
  if (!u || !puedeEscribir(u.rol))
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  const d = emitirInput.safeParse(await req.json());
  if (!d.success)
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const f = d.data,
    c = await db.query.clientes.findFirst({
      where: eq(clientes.id, f.clienteId),
    });
  if (!c)
    return NextResponse.json({ error: "Cliente inválido" }, { status: 400 });
  const letra = c.condicionIva === "responsable_inscripto" ? "A" : "B",
    tipo = (f.tipo === "nc" ? "NC" : f.tipo === "nd" ? "ND" : "") + letra,
    imp = importesComprobante(letra, f.items);
  let importes = imp;
  if (f.tipo === "nc" && f.facturaRefId) {
    const original = await db.query.facturas.findFirst({
        where: eq(facturas.id, f.facturaRefId),
      }),
      notas = await db
        .select()
        .from(facturas)
        .where(
          and(
            eq(facturas.comprobanteAsociadoId, f.facturaRefId),
            sql`${facturas.tipoComprobante} like 'NC%'`,
          ),
        );
    if (original)
      importes = importesNc(tipo, f.alcance, f.items, original, notas);
  }
  const pdf = await pdfFactura({
    id: "borrador",
    origen: "borrador",
    pdfPath: null,
    movimientoId: f.movimientoId,
    puntoVenta: Number(process.env.AFIP_PUNTO_VENTA ?? 3),
    tipoComprobante: tipo,
    codigoComprobante: (
      { A: 1, B: 6, NCA: 3, NCB: 8, NDA: 2, NDB: 7 } as Record<string, number>
    )[tipo],
    numero: 0,
    cae: null,
    caeVencimiento: null,
    docTipo: c.docTipo === "cuit" ? 80 : c.docTipo === "dni" ? 96 : 99,
    docNro: c.docNumero ?? "0",
    importeNeto: importes.neto,
    importeIva: importes.iva,
    importeTotal: importes.total,
    fecha: f.fecha,
    clienteNombre: c.razonSocial,
    clienteEmail: c.mailFacturacion || c.mailContacto,
    clienteDomicilio: domicilioFiscal(c),
    clienteCondicionIva: c.condicionIva,
    motivo: [f.motivo, f.observaciones].filter(Boolean).join(" · "),
    asociado: null,
    items: f.items.map((i) => ({ ...i, producto: i.descripcion, sku: "" })),
    condicionVenta: f.condicionVenta,
  });
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" },
  });
}
