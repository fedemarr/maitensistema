import "server-only";

import PDFDocument from "pdfkit";
import QRCode from "qrcode";

import {
  discriminaIva,
  precioUnitario,
  renglonBruto,
  renglonNeto,
  round2,
} from "../importes";
import type { FacturaCompleta } from "../queries";

/** Datos fijos del emisor (Maitén Pets). No cambian; no hace falta env var. */
export const EMISOR = {
  nombreComercial: "MAITEN PETS",
  razonSocial: "MAITEN PETS",
  cuit: "30718696905",
  domicilio: "Araoz 733 Piso:8 Dpto:A - Ciudad de Buenos Aires",
  condicionIva: "IVA Responsable Inscripto",
  ingresosBrutos: "30-71869690-5",
  inicioActividades: "01/10/2024",
};

const CONDICION_IVA_LABEL: Record<string, string> = {
  responsable_inscripto: "IVA Responsable Inscripto",
  monotributo: "Responsable Monotributo",
  exento: "IVA Sujeto Exento",
  consumidor_final: "Consumidor Final",
};

function fmtFechaCorta(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

/** Como Comprobantes en línea: coma decimal, sin separador de miles ("175800,00"). */
function num(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

async function qrDataUrl(f: FacturaCompleta): Promise<string> {
  const payload = {
    ver: 1,
    fecha: f.fecha,
    cuit: Number(EMISOR.cuit),
    ptoVta: f.puntoVenta,
    tipoCmp: f.codigoComprobante,
    nroCmp: f.numero,
    importe: f.importeTotal,
    moneda: "PES",
    ctz: 1,
    tipoDocRec: f.docTipo,
    nroDocRec: Number(f.docNro) || 0,
    tipoCodAut: "E",
    codAut: Number(f.cae),
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64");
  const url = `https://www.afip.gob.ar/fe/qr/?p=${b64}`;
  return QRCode.toDataURL(url, { margin: 1, width: 200 });
}

type Renglon = {
  codigo: string;
  producto: string;
  cantidad: number;
  unit: number;
  subtotal: number;
};

/** Renglones según el tipo (adenda v1.7 §3): B/C con IVA incluido, A en neto. */
function renglones(f: FacturaCompleta, conIvaDiscriminado: boolean): Renglon[] {
  const rs = f.items.map((it) => ({
    codigo: it.sku,
    producto: it.producto,
    cantidad: Math.abs(it.cantidad),
    unit: precioUnitario(it, conIvaDiscriminado),
    subtotal: conIvaDiscriminado ? renglonNeto(it) : renglonBruto(it),
  }));
  // NC parcial: el importe no es la suma de los ítems de la venta → un renglón por el ajuste.
  const esNc = f.tipoComprobante.startsWith("NC");
  const base = conIvaDiscriminado ? f.importeNeto : f.importeTotal;
  const suma = round2(rs.reduce((a, r) => a + r.subtotal, 0));
  if (esNc && Math.abs(suma - base) > 0.01) {
    const ref = f.asociado
      ? `${f.asociado.tipoComprobante} ${String(f.asociado.puntoVenta).padStart(5, "0")}-${String(f.asociado.numero).padStart(8, "0")}`
      : "";
    return [
      {
        codigo: "",
        producto: `Ajuste s/ ${ref}${f.motivo ? ` · ${f.motivo}` : ""}`,
        cantidad: 1,
        unit: base,
        subtotal: base,
      },
    ];
  }
  return rs;
}

/**
 * PDF de un comprobante con CAE (factura o NC), con el formato de Comprobantes en
 * línea de ARCA (adenda v1.7 §4, D-47): una plantilla por letra que solo cambia la
 * forma de mostrar el IVA. Sin logo de ARCA (no es obligatorio).
 */
export async function pdfFactura(f: FacturaCompleta): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 20, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) =>
    doc.on("end", () => resolve(Buffer.concat(chunks))),
  );

  const X = 20;
  const W = doc.page.width - 40; // 555
  const mid = X + W / 2;
  const esNc = f.tipoComprobante.startsWith("NC");
  const letra = f.tipoComprobante.slice(-1); // "A" | "B" | "C"
  const conIvaDiscriminado = discriminaIva(f.tipoComprobante);
  const titulo = esNc
    ? "NOTA DE CRÉDITO"
    : f.tipoComprobante.startsWith("ND")
      ? "NOTA DE DÉBITO"
      : "FACTURA";
  doc.lineWidth(0.8);
  if (f.origen === "borrador")
    doc
      .fontSize(12)
      .fillColor("red")
      .text("BORRADOR · SIN VALIDEZ FISCAL", 20, 5)
      .fillColor("black");

  const label = (
    t: string,
    v: string,
    x: number,
    y: number,
    opts: { width?: number; boldValue?: boolean } = {},
  ) => {
    doc
      .font("Helvetica-Bold")
      .fontSize(8)
      .text(`${t} `, x, y, { continued: true, width: opts.width });
    doc.font(opts.boldValue ? "Helvetica-Bold" : "Helvetica").text(v);
  };

  // ── ORIGINAL ──
  doc.rect(X, 20, W, 24).stroke();
  doc
    .font("Helvetica-Bold")
    .fontSize(13)
    .text("ORIGINAL", X, 26, { width: W, align: "center" });

  // ── Encabezado: emisor | letra | comprobante ──
  const hY = 44;
  const hH = 118;
  doc.rect(X, hY, W, hH).stroke();
  doc
    .moveTo(mid, hY + 42)
    .lineTo(mid, hY + hH)
    .stroke();
  doc.rect(mid - 22, hY, 44, 42).fillAndStroke("#ffffff", "#000000");
  doc
    .fillColor("#000000")
    .font("Helvetica-Bold")
    .fontSize(24)
    .text(letra, mid - 22, hY + 4, { width: 44, align: "center" });
  doc
    .font("Helvetica-Bold")
    .fontSize(6.5)
    .text(
      `COD. ${String(f.codigoComprobante).padStart(3, "0")}`,
      mid - 22,
      hY + 31,
      {
        width: 44,
        align: "center",
      },
    );

  doc
    .font("Helvetica-Bold")
    .fontSize(12)
    .text(EMISOR.nombreComercial, X + 10, hY + 18, {
      width: W / 2 - 50,
      align: "center",
    });
  label("Razón Social:", EMISOR.razonSocial, X + 8, hY + 52, {
    width: W / 2 - 20,
  });
  label("Domicilio Comercial:", EMISOR.domicilio, X + 8, hY + 70, {
    width: W / 2 - 20,
  });
  label("Condición frente al IVA:", EMISOR.condicionIva, X + 8, hY + 98, {
    width: W / 2 - 20,
    boldValue: true,
  });

  const rx = mid + 30;
  doc
    .font("Helvetica-Bold")
    .fontSize(esNc ? 16 : 20)
    .text(titulo, rx, hY + 10);
  label("Punto de Venta:", String(f.puntoVenta).padStart(5, "0"), rx, hY + 42, {
    boldValue: true,
  });
  label("Comp. Nro:", String(f.numero).padStart(8, "0"), rx + 120, hY + 42, {
    boldValue: true,
  });
  label("Fecha de Emisión:", fmtFechaCorta(f.fecha), rx, hY + 56, {
    boldValue: true,
  });
  label("CUIT:", EMISOR.cuit, rx, hY + 78);
  label("Ingresos Brutos:", EMISOR.ingresosBrutos, rx, hY + 90);
  label(
    "Fecha de Inicio de Actividades:",
    EMISOR.inicioActividades,
    rx,
    hY + 102,
  );

  // ── Receptor ──
  const rY = hY + hH + 4;
  const rH = 56;
  doc.rect(X, rY, W, rH).stroke();
  const docLabel =
    f.docTipo === 80 ? "CUIT:" : f.docTipo === 96 ? "DNI:" : "Doc.:";
  label(docLabel, f.docTipo === 99 ? "—" : f.docNro, X + 6, rY + 6);
  label(
    "Apellido y Nombre / Razón Social:",
    (f.clienteNombre ?? "Consumidor Final").toUpperCase(),
    X + 200,
    rY + 6,
    {
      width: W - 206,
    },
  );
  label(
    "Condición frente al IVA:",
    CONDICION_IVA_LABEL[f.clienteCondicionIva ?? "consumidor_final"] ??
      "Consumidor Final",
    X + 6,
    rY + 22,
  );
  // Domicilio del receptor: el fiscal congelado al emitir; si no hay, se omite (no se inventa).
  if (f.clienteDomicilio)
    label("Domicilio:", f.clienteDomicilio, X + 270, rY + 22, {
      width: W - 276,
    });
  if (f.condicionVenta)
    label("Condición de venta:", f.condicionVenta, X + 6, rY + 40);
  if (f.asociado) {
    label(
      "Comprobante asociado:",
      `${f.asociado.tipoComprobante} ${String(f.asociado.puntoVenta).padStart(5, "0")}-${String(f.asociado.numero).padStart(8, "0")}`,
      X + 270,
      rY + 40,
    );
  }

  // ── Tabla de renglones ──
  const tY = rY + rH + 4;
  const cols = [
    { t: "Código", x: X, w: 70, a: "left" as const },
    { t: "Producto / Servicio", x: X + 70, w: 165, a: "left" as const },
    { t: "Cantidad", x: X + 235, w: 50, a: "right" as const },
    { t: "U. Medida", x: X + 285, w: 50, a: "left" as const },
    { t: "Precio Unit.", x: X + 335, w: 62, a: "right" as const },
    { t: "% Bonif", x: X + 397, w: 34, a: "right" as const },
    { t: "Imp. Bonif.", x: X + 431, w: 50, a: "right" as const },
    { t: "Subtotal", x: X + 481, w: W - 481, a: "right" as const },
  ];
  doc.rect(X, tY, W, 16).fillAndStroke("#d9d9d9", "#000000");
  doc.fillColor("#000000").font("Helvetica-Bold").fontSize(7.5);
  for (const c of cols)
    doc.text(c.t, c.x + 3, tY + 5, { width: c.w - 6, align: c.a });

  let y = tY + 22;
  const paginaDetalle = () => {
    doc.addPage();
    doc
      .font("Helvetica-Bold")
      .fontSize(10)
      .text(
        `${EMISOR.nombreComercial} · ${titulo} ${letra} · ${String(f.puntoVenta).padStart(5, "0")}-${String(f.numero).padStart(8, "0")}`,
        X,
        20,
        { width: W },
      );
    doc.rect(X, 45, W, 16).fillAndStroke("#d9d9d9", "#000000");
    doc.fillColor("#000000").font("Helvetica-Bold").fontSize(7.5);
    for (const c of cols)
      doc.text(c.t, c.x + 3, 50, { width: c.w - 6, align: c.a });
    y = 68;
  };
  doc.font("Helvetica").fontSize(7.5);
  for (const r of renglones(f, conIvaDiscriminado)) {
    const vals = [
      r.codigo,
      r.producto,
      num(r.cantidad),
      "unidades",
      num(r.unit),
      "0,00",
      "0,00",
      num(r.subtotal),
    ];
    const alto = Math.max(
      doc.heightOfString(r.producto, { width: cols[1].w - 6 }),
      10,
    );
    if (y + alto > 535) paginaDetalle();
    doc.font("Helvetica").fontSize(7.5);
    cols.forEach((c, i) =>
      doc.text(vals[i], c.x + 3, y, { width: c.w - 6, align: c.a }),
    );
    y += alto + 6;
  }
  if (f.motivo) {
    if (y + doc.heightOfString(f.motivo, { width: W - 12 }) > 535)
      paginaDetalle();
    doc.fontSize(8).text(f.motivo, X + 6, y + 8, { width: W - 12 });
    y = doc.y + 10;
  }

  // ── Totales (abajo a la derecha) ──
  const totY = Math.max(560, y + 10);
  const totH = 130;
  doc.rect(X, totY, W, totH).stroke();
  const filaTotal = (t: string, v: number, yy: number, bold = false) => {
    doc
      .font("Helvetica-Bold")
      .fontSize(bold ? 10 : 8.5)
      .text(`${t} $`, X + 250, yy, { width: 200, align: "right" });
    doc.text(num(v), X + 455, yy, { width: W - 465, align: "right" });
  };
  let ty = totY + 12;
  if (conIvaDiscriminado) {
    filaTotal("Importe Neto Gravado:", f.importeNeto, ty);
    ty += 14;
    filaTotal("IVA 21%:", f.importeIva, ty);
    ty += 14;
    filaTotal("Importe Otros Tributos:", 0, ty);
    ty += 16;
    filaTotal("Importe Total:", f.importeTotal, ty, true);
  } else {
    filaTotal("Subtotal:", f.importeTotal, ty);
    ty += 16;
    filaTotal("Importe Otros Tributos:", 0, ty);
    ty += 18;
    filaTotal("Importe Total:", f.importeTotal, ty, true);
    // Ley 27.743: IVA contenido, en B y C.
    const lY = totY + 82;
    doc
      .moveTo(X, lY)
      .lineTo(X + W, lY)
      .stroke();
    doc
      .font("Helvetica-BoldOblique")
      .fontSize(8)
      .text(
        "Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)",
        X + 4,
        lY + 4,
        {
          underline: true,
        },
      );
    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .text("IVA Contenido: $", X + 100, lY + 22, {
        width: 110,
        align: "right",
      });
    doc.text(num(f.importeIva), X + 215, lY + 22, { width: 80, align: "left" });
  }

  // ── Pie: QR, CAE, paginación ──
  const pY = totY + totH + 14;
  if (f.cae && f.caeVencimiento) {
    const qr = await qrDataUrl(f);
    doc.image(qr, X + 4, pY, { width: 80 });
    doc
      .font("Helvetica-BoldOblique")
      .fontSize(9)
      .text("Comprobante Autorizado", X + 100, pY + 40);
    doc
      .font("Helvetica-BoldOblique")
      .fontSize(6)
      .text(
        "Esta Agencia no se responsabiliza por los datos ingresados en el detalle de la operación",
        X + 100,
        pY + 56,
      );
    doc
      .font("Helvetica-Bold")
      .fontSize(9)
      .text("CAE N°:", X + 360, pY + 4, { width: 70, align: "right" });
    doc.font("Helvetica").text(f.cae, X + 434, pY + 4);
    doc.font("Helvetica-Bold").text("Fecha de Vto. de CAE:", X + 300, pY + 18, {
      width: 130,
      align: "right",
    });
    doc
      .font("Helvetica")
      .text(fmtFechaCorta(f.caeVencimiento), X + 434, pY + 18);
  } else {
    doc
      .font("Helvetica")
      .fontSize(9)
      .text(
        f.origen === "borrador"
          ? "BORRADOR · SIN VALIDEZ FISCAL"
          : "Comprobante externo: emitido fuera del sistema, sin CAE propio.",
        X,
        pY,
      );
  }
  const paginas = doc.bufferedPageRange();
  for (let n = 0; n < paginas.count; n++) {
    doc.switchToPage(paginas.start + n);
    doc
      .font("Helvetica-Bold")
      .fontSize(8)
      .text(`Pág. ${n + 1}/${paginas.count}`, X + 230, doc.page.height - 28, {
        lineBreak: false,
      });
  }

  doc.end();
  return done;
}
