"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { db } from "@/db";
import { configuracionConsignacion, remitos } from "@/db/schema";
import { pdfEnBucket } from "@/features/afip/lib/pdf-subido";
import { crearMovimientoComo, revalidar } from "@/features/movimientos/lib/crear";
import { transaccion } from "@/features/movimientos/lib/tx";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";

import { rendirEnTx } from "./lib/rendicion";
import { pdfRemito } from "./lib/remito-pdf";
import { remitoCompleto } from "./queries";
import {
  configConsignacionInput,
  type ConfigConsignacionInput,
  type RendicionInput,
} from "./schema";

export type Resultado<T = object> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

const revalidarConsig = () => {
  revalidar();
  revalidatePath("/consignaciones");
  revalidatePath("/tesoreria");
  revalidatePath("/facturacion");
};

const sincronizarTN = () =>
  after(async () => {
    const { sincronizarStockSeguro } = await import("@/features/tiendanube/sync");
    await sincronizarStockSeguro();
  });

/** Rendir (§3): venta + devolución (+ baja no apta) + recibo a cuenta, en un gesto. */
export async function rendirConsignacion(
  input: RendicionInput,
): Promise<Resultado<{ id: string; ventaId: string | null; total: number }>> {
  const user = await requireRole(["admin", "ventas"]);
  if (
    input.comprobante === "externa" &&
    input.externa?.pdfPath &&
    !(await pdfEnBucket(input.externa.pdfPath))
  )
    return { ok: false, error: "No se encontró el PDF subido. Probá adjuntarlo de nuevo." };
  const r = await transaccion((tx) => rendirEnTx(tx, input, user.id));
  if (!r.ok) return r;
  for (const a of r.auditoria)
    await registrarAuditoria({
      actorId: user.id,
      accion: "crear",
      entidad: String(a.entidad),
      entidadId: String(a.id),
      datos: a.datos,
    });
  await registrarAuditoria({
    actorId: user.id,
    accion: "crear",
    entidad: "rendicion_consignacion",
    entidadId: r.id,
    datos: {
      clienteId: input.clienteId,
      venta: r.ventaId,
      devolucion: r.devolucionId,
      recibo: r.reciboId,
      total: r.total,
    },
  });
  revalidarConsig();
  revalidatePath(`/clientes/${input.clienteId}`);
  if (r.devolucionId) sincronizarTN();
  return { ok: true, id: r.id, ventaId: r.ventaId, total: r.total };
}

/** Entregar más / Nueva consignación (§5): el movimiento Consignación + plazo + remito. */
export async function entregarConsignacion(input: {
  clienteId: string;
  fecha: string;
  rendirAntesDe: string;
  observaciones: string;
  items: { productoId: string; cantidad: number }[];
}): Promise<Resultado<{ id: string; remitoId: string | null }>> {
  const user = await requireRole(["admin", "ventas"]);
  const r = await crearMovimientoComo(
    {
      tipo: "consignacion",
      fecha: input.fecha,
      clienteId: input.clienteId,
      loteId: "",
      observaciones: input.observaciones,
      rendirAntesDe: input.rendirAntesDe,
      items: input.items.filter((i) => i.cantidad > 0),
    },
    user.id,
  );
  if (!r.ok) return r;
  revalidarConsig();
  sincronizarTN();
  return { ok: true, id: r.id, remitoId: r.remitoId ?? null };
}

export async function guardarConfigConsignacion(
  input: ConfigConsignacionInput,
): Promise<Resultado> {
  const user = await requireRole(["admin"]);
  const p = configConsignacionInput.safeParse(input);
  if (!p.success)
    return { ok: false, error: p.error.issues[0]?.message ?? "Datos inválidos." };
  await db
    .insert(configuracionConsignacion)
    .values({ id: 1, ...p.data })
    .onConflictDoUpdate({ target: configuracionConsignacion.id, set: p.data });
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "configuracion_consignacion",
    datos: p.data,
  });
  revalidatePath("/consignaciones");
  revalidatePath("/");
  return { ok: true };
}

/** Manda el remito por mail al cliente (§7). */
export async function enviarRemito(
  remitoId: string,
  destino?: string,
): Promise<Resultado<{ a: string }>> {
  const user = await requireRole(["admin", "ventas"]);
  const r = await remitoCompleto(remitoId);
  if (!r) return { ok: false, error: "No se encontró el remito." };
  const a = (destino ?? r.mail ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a))
    return { ok: false, error: "El cliente no tiene un mail válido cargado." };
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!apiKey || !from)
    return { ok: false, error: "Envío de mail no configurado (falta RESEND_API_KEY)." };
  const pdf = await pdfRemito(r);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [a],
      subject: `Remito ${r.numeroTexto} — mercadería en consignación · Maitén Pets`,
      html:
        `<p>Hola ${r.cliente},</p>` +
        `<p>Te adjuntamos el remito ${r.numeroTexto} de la mercadería que te dejamos en consignación.</p>` +
        `<p>${r.leyenda}</p><p>¡Gracias!</p>`,
      attachments: [
        { filename: `remito-${r.numeroTexto}.pdf`, content: pdf.toString("base64") },
      ],
    }),
  });
  if (!res.ok)
    return { ok: false, error: `No se pudo enviar el mail (${res.status}).` };
  await db
    .update(remitos)
    .set({ enviadoA: a, enviadoEn: new Date() })
    .where(eq(remitos.id, remitoId));
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "remito",
    entidadId: remitoId,
    datos: { campo: "envio", a },
  });
  revalidatePath("/consignaciones");
  return { ok: true, a };
}
