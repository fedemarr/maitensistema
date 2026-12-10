import "server-only";
import { db } from "@/db";
import { documentosTesoreria, proveedores } from "@/db/schema";
import { eq } from "drizzle-orm";
import { pdfDocumento } from "./pdf";
export async function enviarDocumento(id: string) {
  const d = await db.query.documentosTesoreria.findFirst({
    where: eq(documentosTesoreria.id, id),
  });
  if (!d || d.tipo !== "orden_pago" || !d.terceroId) return;
  const p = await db.query.proveedores.findFirst({
      where: eq(proveedores.id, d.terceroId),
    }),
    to = p?.mailPago || p?.email;
  if (!to) return;
  let error: string | null = null;
  try {
    if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM)
      throw new Error("Envío de mail no configurado.");
    const pdf = await pdfDocumento(id);
    if (!pdf) throw new Error("No se pudo generar el PDF.");
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM,
        to: [to],
        subject: `Maitén Pets · Orden de pago OP-${String(d.numero).padStart(4, "0")}`,
        text: "Adjuntamos la orden de pago. Gracias.",
        attachments: [
          { filename: `OP-${d.numero}.pdf`, content: pdf.toString("base64") },
        ],
      }),
    });
    if (!res.ok)
      throw new Error(`El proveedor de mail respondió ${res.status}.`);
  } catch (e) {
    error = e instanceof Error ? e.message : "Error de envío";
  }
  await db
    .update(documentosTesoreria)
    .set({ enviadoEn: error ? null : new Date(), envioError: error })
    .where(eq(documentosTesoreria.id, id));
}
