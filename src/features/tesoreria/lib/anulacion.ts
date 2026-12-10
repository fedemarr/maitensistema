import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  documentosTesoreria,
  movimientosTesoreria,
  ccMovimientos,
} from "@/db/schema";
import type { Tx } from "@/features/finanzas/lib/posting";
import { bloquear, revertir, actualizarCobros } from "./ledger";
export async function anularComo(
  tx: Tx,
  id: string,
  motivo: string,
  fecha: string,
  actor: string,
) {
  z.uuid().parse(id);
  z.string()
    .trim()
    .min(5, "Explicá el motivo (al menos 5 caracteres).")
    .max(500)
    .parse(motivo);
  z.iso.date().parse(fecha);
  await bloquear(tx);
  const doc = await tx.query.documentosTesoreria.findFirst({
    where: eq(documentosTesoreria.id, id),
  });
  if (!doc || doc.estado !== "confirmado" || !doc.asientoId)
    throw new Error("Documento inválido o ya anulado.");
  const medios = await tx
    .select()
    .from(movimientosTesoreria)
    .where(eq(movimientosTesoreria.documentoId, id));
  if (medios.some((m) => m.extractoLineaId))
    throw new Error(
      "El documento está cruzado. Reimputá o registrá una devolución.",
    );
  const [usados] = await tx
    .select({
      n: sql<string>`coalesce(sum(${documentosTesoreria.creditoUsado}),0)`,
    })
    .from(documentosTesoreria)
    .where(
      and(
        eq(documentosTesoreria.tipo, doc.tipo),
        eq(
          documentosTesoreria.terceroId,
          doc.terceroId ?? "00000000-0000-0000-0000-000000000000",
        ),
        eq(documentosTesoreria.estado, "confirmado"),
      ),
    );
  if (Number(doc.aCuenta) > 0 && Number(usados.n) > 0)
    throw new Error(
      "El saldo a cuenta fue utilizado. Reimputá los documentos antes de anular.",
    );
  const reversa = await revertir(tx, doc.asientoId, fecha, motivo, actor);
  await tx
    .update(documentosTesoreria)
    .set({
      estado: "anulado",
      anuladoPor: actor,
      anuladoEn: new Date(),
      anuladoMotivo: motivo,
      asientoReversionId: reversa,
    })
    .where(eq(documentosTesoreria.id, id));
  await tx
    .update(movimientosTesoreria)
    .set({ excluido: true })
    .where(eq(movimientosTesoreria.documentoId, id));
  for (const m of medios)
    await tx.insert(movimientosTesoreria).values({
      cuentaId: m.cuentaId,
      documentoId: id,
      fecha,
      importe: String(-Number(m.importe)),
      descripcion: `Anulación · ${m.descripcion}`,
      excluido: true,
    });
  if (doc.terceroId)
    await tx.insert(ccMovimientos).values({
      entidadTipo: ["recibo", "devolucion_cliente"].includes(doc.tipo)
        ? "cliente"
        : "proveedor",
      entidadId: doc.terceroId,
      fecha,
      concepto: `Anulación · ${doc.descripcion}`,
      debe:
        doc.tipo === "recibo"
          ? String(
              Number(doc.total) +
                Number(doc.imputado) -
                Math.min(
                  Number(doc.imputado),
                  Number(doc.total) + Number(doc.creditoUsado),
                ),
            )
          : "0",
      haber: ["orden_pago", "devolucion_cliente"].includes(doc.tipo)
        ? String(
            Number(doc.total) +
              Math.max(
                0,
                Number(doc.imputado) -
                  Number(doc.total) -
                  Number(doc.creditoUsado),
              ),
          )
        : "0",
      origen: "ajuste",
      creadoPor: actor,
    });
  await actualizarCobros(tx);
  return id;
}
