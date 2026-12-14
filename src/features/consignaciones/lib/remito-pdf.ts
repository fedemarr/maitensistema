import "server-only";

import PDFDocument from "pdfkit";

import { EMISOR } from "@/features/afip/lib/pdf";

import type { RemitoCompleto } from "../queries";

const IVA_LABEL: Record<string, string> = {
  responsable_inscripto: "IVA Responsable Inscripto",
  monotributo: "Responsable Monotributo",
  exento: "IVA Sujeto Exento",
  consumidor_final: "Consumidor Final",
};

const fecha = (iso: string | null) => {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

/**
 * Remito de consignación (adenda v1.12 §7): datos de Maitén, cliente y
 * condición IVA, leyenda de consignación con el plazo, renglones con cantidad,
 * producto, lote y vencimiento, observaciones y dos firmas. Remito X: interno,
 * sin valor fiscal (el tipo final lo confirma la contadora).
 */
export async function pdfRemito(r: RemitoCompleto): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 20 });
  const chunks: Buffer[] = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));

  const X = 20;
  const W = doc.page.width - 40;
  const mid = X + W / 2;
  doc.lineWidth(0.8);

  // Encabezado: emisor | letra | remito.
  const hY = 20;
  const hH = 110;
  doc.rect(X, hY, W, hH).stroke();
  doc.moveTo(mid, hY + 42).lineTo(mid, hY + hH).stroke();
  doc.rect(mid - 22, hY, 44, 42).stroke();
  doc.font("Helvetica-Bold").fontSize(24).text(r.tipo, mid - 22, hY + 4, { width: 44, align: "center" });
  doc.font("Helvetica-Bold").fontSize(5.5).text(
    r.tipo === "X" ? "NO VÁLIDO COMO FACTURA" : "REMITO",
    mid - 22,
    hY + 31,
    { width: 44, align: "center" },
  );
  doc.font("Helvetica-Bold").fontSize(12).text(EMISOR.nombreComercial, X + 10, hY + 16, {
    width: W / 2 - 50,
    align: "center",
  });
  doc.font("Helvetica").fontSize(8);
  doc.text(`Razón Social: ${EMISOR.razonSocial}`, X + 8, hY + 50, { width: W / 2 - 20 });
  doc.text(`Domicilio: ${EMISOR.domicilio}`, X + 8, hY + 64, { width: W / 2 - 20 });
  doc.text(`Condición frente al IVA: ${EMISOR.condicionIva}`, X + 8, hY + 90, { width: W / 2 - 20 });

  const rx = mid + 30;
  doc.font("Helvetica-Bold").fontSize(20).text("REMITO", rx, hY + 8);
  doc.fontSize(9).text(`N.º ${r.numeroTexto}`, rx, hY + 40);
  doc.font("Helvetica").fontSize(8.5);
  doc.text(`Fecha: ${fecha(r.fecha)}`, rx, hY + 56);
  doc.text(`CUIT: ${EMISOR.cuit}`, rx, hY + 72);
  doc.text(`Ingresos Brutos: ${EMISOR.ingresosBrutos}`, rx, hY + 84);
  doc.text(`Inicio de actividades: ${EMISOR.inicioActividades}`, rx, hY + 96);

  // Cliente.
  const cY = hY + hH + 4;
  doc.rect(X, cY, W, 52).stroke();
  doc.font("Helvetica-Bold").fontSize(8.5).text("Señor(es): ", X + 6, cY + 6, { continued: true });
  doc.font("Helvetica").text(r.razonSocial.toUpperCase());
  doc.font("Helvetica-Bold").text("Condición frente al IVA: ", X + 6, cY + 20, { continued: true });
  doc.font("Helvetica").text(IVA_LABEL[r.condicionIva ?? "consumidor_final"] ?? "—");
  if (r.doc) doc.text(r.doc.replace("cuit", "CUIT").replace("dni", "DNI"), X + 300, cY + 20);
  if (r.domicilio)
    doc.font("Helvetica-Bold").text("Domicilio: ", X + 6, cY + 34, { continued: true }).font("Helvetica").text(r.domicilio);

  // Leyenda de consignación.
  const lY = cY + 58;
  doc.rect(X, lY, W, 26).fillAndStroke("#f3f3f3", "#000000");
  doc.fillColor("#000000").font("Helvetica-Bold").fontSize(9).text(r.leyenda, X + 8, lY + 8, { width: W - 16 });

  // Renglones.
  const tY = lY + 32;
  const cols = [
    { t: "Cant.", x: X, w: 50, a: "right" as const },
    { t: "Código", x: X + 50, w: 90, a: "left" as const },
    { t: "Producto", x: X + 140, w: 235, a: "left" as const },
    { t: "Lote", x: X + 375, w: 100, a: "left" as const },
    { t: "Vence", x: X + 475, w: W - 475, a: "left" as const },
  ];
  doc.rect(X, tY, W, 16).fillAndStroke("#d9d9d9", "#000000");
  doc.fillColor("#000000").font("Helvetica-Bold").fontSize(8);
  for (const c of cols) doc.text(c.t, c.x + 4, tY + 5, { width: c.w - 8, align: c.a });
  let y = tY + 22;
  doc.font("Helvetica").fontSize(8.5);
  let unidades = 0;
  for (const l of r.lineasRemito) {
    unidades += l.cantidad;
    const vals = [String(l.cantidad), l.sku, l.producto, l.lote, fecha(l.vencimiento)];
    const alto = Math.max(doc.heightOfString(l.producto, { width: cols[2].w - 8 }), 10);
    cols.forEach((c, i) => doc.text(vals[i], c.x + 4, y, { width: c.w - 8, align: c.a }));
    y += alto + 6;
  }
  doc.moveTo(X, y).lineTo(X + W, y).stroke();
  doc.font("Helvetica-Bold").text(`Total: ${unidades} unidades`, X + 4, y + 6);
  y += 26;

  if (r.observaciones) {
    doc.font("Helvetica-Bold").fontSize(8.5).text("Observaciones: ", X + 4, y, { continued: true });
    doc.font("Helvetica").text(r.observaciones, { width: W - 8 });
    y = doc.y + 10;
  }

  // Firmas.
  const fY = Math.max(y + 60, 640);
  doc.moveTo(X + 30, fY).lineTo(X + 230, fY).stroke();
  doc.moveTo(X + W - 230, fY).lineTo(X + W - 30, fY).stroke();
  doc.font("Helvetica").fontSize(8.5);
  doc.text(`Entregó · ${EMISOR.nombreComercial}`, X + 30, fY + 4, { width: 200, align: "center" });
  doc.text("Recibí conforme · firma", X + W - 230, fY + 4, { width: 200, align: "center" });
  doc.text("Aclaración y DNI: ____________________", X + W - 230, fY + 22, { width: 200, align: "center" });

  doc.end();
  return done;
}
