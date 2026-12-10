import PDFDocument from "pdfkit";
import { documentoCompleto } from "../queries";
import { etiquetaDocumento } from "../schema";
import { db } from "@/db";
import {
  cuentasTesoreria,
  clientes,
  proveedores,
  facturas,
  comprobantesProveedor,
} from "@/db/schema";
import { eq } from "drizzle-orm";
export async function pdfDocumento(id: string) {
  const d = await documentoCompleto(id);
  if (!d) return null;
  const [cuentas, c, p] = await Promise.all([
    db.select().from(cuentasTesoreria),
    d.terceroId
      ? db.query.clientes.findFirst({ where: eq(clientes.id, d.terceroId) })
      : null,
    d.terceroId
      ? db.query.proveedores.findFirst({
          where: eq(proveedores.id, d.terceroId),
        })
      : null,
  ]);
  const doc = new PDFDocument({ size: "A4", margin: 45 }),
    chunks: Buffer[] = [];
  doc.on("data", (b) => chunks.push(b));
  const ended = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.fontSize(20).text("MAITÉN PETS");
  doc
    .moveDown()
    .fontSize(16)
    .text(
      `${d.tipo === "recibo" ? "Recibo" : d.tipo === "orden_pago" ? "Orden de pago" : "Movimiento de tesorería"} ${etiquetaDocumento(d.tipo, d.numero)}`,
    );
  doc
    .fontSize(11)
    .text(`Fecha: ${d.fecha} · Estado: ${d.estado}`)
    .text(`Cliente / proveedor: ${c?.razonSocial ?? p?.nombre ?? "—"}`)
    .moveDown()
    .text(d.descripcion);
  doc.moveDown().fontSize(13).text("Imputaciones");
  for (const i of d.imputaciones) {
    const f = i.facturaId
        ? await db.query.facturas.findFirst({
            where: eq(facturas.id, i.facturaId),
          })
        : null,
      cp = i.comprobanteProveedorId
        ? await db.query.comprobantesProveedor.findFirst({
            where: eq(comprobantesProveedor.id, i.comprobanteProveedorId),
          })
        : null;
    doc
      .fontSize(11)
      .text(
        `${f ? f.tipoComprobante + " " + f.numero : cp ? cp.tipo + " " + cp.numero : "Venta sin comprobante"}: $ ${Number(i.importe).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`,
      );
  }
  doc.moveDown().fontSize(13).text("Medios de pago");
  for (const m of d.medios.filter((m) => !m.excluido))
    doc
      .fontSize(11)
      .text(
        `${cuentas.find((c) => c.id === m.cuentaId)?.nombre} · $ ${Math.abs(Number(m.importe)).toLocaleString("es-AR", { minimumFractionDigits: 2 })} · ${m.referencia ?? ""}`,
      );
  doc
    .moveDown()
    .fontSize(13)
    .text(
      `Total: $ ${Number(d.total).toLocaleString("es-AR", { minimumFractionDigits: 2 })}`,
    )
    .fontSize(11)
    .text(`A cuenta: $ ${d.aCuenta}`);
  if (d.anuladoMotivo)
    doc.moveDown().fillColor("red").text(`ANULADO · ${d.anuladoMotivo}`);
  doc
    .moveDown()
    .fillColor("black")
    .fontSize(9)
    .text(
      "Documento interno de tesorería. No reemplaza un comprobante fiscal.",
    );
  doc.end();
  return ended;
}
