import "server-only";
import { and, eq } from "drizzle-orm";
import {
  proveedores,
  rubros,
  comprobantesProveedor,
  ccMovimientos,
} from "@/db/schema";
import type { Tx } from "@/features/finanzas/lib/posting";
import { asiento, bloquear } from "./ledger";
import { importesProveedor, type ComprobanteInput } from "../schema";
export async function crearComprobante(
  tx: Tx,
  d: ComprobanteInput,
  actor: string,
) {
  await bloquear(tx);
  const p = await tx.query.proveedores.findFirst({
      where: eq(proveedores.id, d.proveedorId),
    }),
    r = await tx.query.rubros.findFirst({
      where: eq(rubros.id, d.rubroId),
    });
  if (!p || !p.activo || !r?.cuentaContableId || !r.activo)
    throw new Error(
      "Elegí un proveedor activo y un rubro con cuenta contable.",
    );
  const numero =
    d.tipo === "SIN_COMPROBANTE"
      ? `SC-${crypto.randomUUID().slice(0, 8)}`
      : d.numero;
  if (
    await tx.query.comprobantesProveedor.findFirst({
      where: and(
        eq(comprobantesProveedor.proveedorId, d.proveedorId),
        eq(comprobantesProveedor.tipo, d.tipo),
        eq(comprobantesProveedor.numero, numero),
      ),
    })
  )
    throw new Error("Ese comprobante ya está cargado para el proveedor.");
  const imp = importesProveedor(d.tipo, d.importe, d.alicuotaIva),
    desc = `${d.tipo} ${numero} · ${p.nombre}`;
  const asientoId = await asiento(
    tx,
    d.fechaEmision,
    desc,
    actor,
    [
      { cuentaId: r.cuentaContableId, debe: imp.neto, haber: 0 },
      ...(imp.iva ? [{ codigo: "1.1.7", debe: imp.iva, haber: 0 }] : []),
      { codigo: "2.1.1", debe: 0, haber: imp.total },
    ],
    d.periodoDevengado,
  );
  const [c] = await tx
    .insert(comprobantesProveedor)
    .values({
      proveedorId: d.proveedorId,
      rubroId: d.rubroId,
      tipo: d.tipo,
      numero,
      fechaEmision: d.fechaEmision,
      vencimiento: d.vencimiento,
      periodoDevengado: d.periodoDevengado,
      neto: String(imp.neto),
      iva: String(imp.iva),
      total: String(imp.total),
      alicuotaIva: String(d.tipo === "A" ? d.alicuotaIva : 0),
      sinRespaldoFiscal: d.tipo === "SIN_COMPROBANTE",
      asientoId,
      pdfPath: d.pdfPath,
      creadoPor: actor,
    })
    .returning();
  await tx.insert(ccMovimientos).values({
    entidadTipo: "proveedor",
    entidadId: d.proveedorId,
    fecha: d.fechaEmision,
    concepto: desc,
    debe: "0",
    haber: String(imp.total),
    origen: "compra_credito",
    creadoPor: actor,
  });
  return c.id;
}
