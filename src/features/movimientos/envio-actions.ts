"use server";
import { z } from "zod";
import { eq, and, sql } from "drizzle-orm";
import { db } from "@/db";
import { movimientos, facturas, auditoria } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { bloquearStock } from "@/features/stock/fefo";
import { netoDeBruto, round2 } from "@/features/afip/importes";
import { revalidatePath } from "next/cache";
export async function guardarEnvioVenta(
  id: string,
  input: { bruto: number; descripcion: string },
) {
  const u = await requireRole(["admin", "ventas"]);
  try {
    const d = z
      .object({
        bruto: z.number().finite().min(0).max(100000000),
        descripcion: z.string().trim().max(300),
      })
      .parse(input);
    z.uuid().parse(id);
    await db.transaction(async (tx) => {
      await bloquearStock(tx);
      const [m] = await tx
        .select()
        .from(movimientos)
        .where(eq(movimientos.id, id))
        .for("update");
      if (
        !m ||
        !["venta", "venta_consignacion"].includes(m.tipo) ||
        m.estado !== "vigente" ||
        m.estadoFacturacion !== "pendiente"
      )
        throw Error(
          "El envío solo se modifica en ventas pendientes de facturar.",
        );
      const existe = await tx
        .select({ id: facturas.id })
        .from(facturas)
        .where(
          and(
            eq(facturas.movimientoId, id),
            sql`${facturas.tipoComprobante} in ('A','B','C')`,
          ),
        );
      if (existe.length) throw Error("La venta ya tiene comprobante.");
      await tx
        .update(movimientos)
        .set({
          envioCobradoBruto: String(round2(d.bruto)),
          envioCobradoNeto: String(netoDeBruto(d.bruto)),
          envioDescripcion: d.descripcion || null,
          envioOrigen: "MANUAL",
        })
        .where(eq(movimientos.id, id));
      await tx
        .insert(auditoria)
        .values({
          actorId: u.id,
          accion: "editar",
          entidad: "movimiento",
          entidadId: id,
          datos: JSON.stringify({
            campo: "envio",
            antes: {
              bruto: m.envioCobradoBruto,
              descripcion: m.envioDescripcion,
            },
            despues: d,
          }),
        });
    });
    for (const p of [
      "/movimientos",
      `/movimientos/${id}`,
      "/facturacion",
      "/reportes",
    ])
      revalidatePath(p);
    return { ok: true as const };
  } catch (e) {
    return {
      ok: false as const,
      error: e instanceof Error ? e.message : "No se pudo guardar el envío.",
    };
  }
}
