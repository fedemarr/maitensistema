"use server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { db } from "@/db";
import { facturas, clientes, borradoresFactura } from "@/db/schema";
import { requireRole } from "@/lib/auth";
import { registrarAuditoria } from "@/lib/audit";
import { emitirInput, borradorInput, type EmitirInput } from "./schema";

import { feCompUltimoAutorizado } from "@/features/afip/lib/wsfe";
import { enviarFacturaPorMail } from "@/features/afip/lib/mailer";
import { puntoVentaSistema } from "@/features/afip/lib/estado";

export async function guardarBorrador(input: EmitirInput, id?: string) {
  const u = await requireRole(["admin", "ventas"]);
  const d = borradorInput.parse(input);
  const bid = id ?? d.solicitudId;
  const anterior = await db.query.borradoresFactura.findFirst({
    where: eq(borradoresFactura.id, bid),
  });
  if (anterior && JSON.parse(anterior.datos).intento)
    return {
      ok: false as const,
      error:
        "La emisión está pendiente de recuperar; sus datos no se pueden modificar.",
    };
  await db
    .insert(borradoresFactura)
    .values({ id: bid, datos: JSON.stringify(d), creadoPor: u.id })
    .onConflictDoUpdate({
      target: borradoresFactura.id,
      set: { datos: JSON.stringify(d) },
    });
  await registrarAuditoria({
    actorId: u.id,
    accion: "crear",
    entidad: "borrador_factura",
    entidadId: bid,
  });
  revalidatePath("/facturacion");
  return { ok: true as const, id: bid };
}
export async function borrarBorrador(id: string) {
  const u = await requireRole(["admin", "ventas"]);
  const d = await db.query.borradoresFactura.findFirst({
    where: eq(borradoresFactura.id, id),
  });
  if (d && JSON.parse(d.datos).intento)
    return {
      ok: false as const,
      error: "Hay una emisión en proceso. Reintentá su recuperación.",
    };
  await db.delete(borradoresFactura).where(eq(borradoresFactura.id, id));
  await registrarAuditoria({
    actorId: u.id,
    accion: "borrar",
    entidad: "borrador_factura",
    entidadId: id,
  });
  revalidatePath("/facturacion");
  return { ok: true as const };
}
export async function emitirComprobante(input: EmitirInput) {
  const u = await requireRole(["admin", "ventas"]),
    parsed = emitirInput.safeParse(input);
  if (!parsed.success)
    return {
      ok: false as const,
      error: parsed.error.issues.map((i) => i.message).join(" "),
    };
  const d = parsed.data;
  try {
    const existente = await db.query.facturas.findFirst({
      where: eq(facturas.solicitudId, d.solicitudId),
    });
    if (existente) return { ok: true as const, id: existente.id };
    const id = await (await import("./lib/emision")).emitirComo(d, u.id);
    await db
      .delete(borradoresFactura)
      .where(eq(borradoresFactura.id, d.solicitudId));
    await registrarAuditoria({
      actorId: u.id,
      accion: "crear",
      entidad: "factura",
      entidadId: id,
    });
    await enviarFacturaPorMail(id);
    after(async () => {
      await (
        await import("@/features/tiendanube/sync")
      ).sincronizarStockSeguro();
    });
    for (const p of [
      "/facturacion",
      "/movimientos",
      "/stock",
      "/tesoreria",
      "/clientes",
      "/finanzas",
      "/reportes",
    ])
      revalidatePath(p, "layout");
    return { ok: true as const, id };
  } catch (e) {
    return {
      ok: false as const,
      error:
        e instanceof Error ? e.message : "No se pudo emitir el comprobante.",
    };
  }
}
export async function cargarDatosFactura() {
  await requireRole(["admin", "ventas"]);
  return (await import("./queries")).datosFacturacion();
}
export async function proximoComprobante(
  tipo: "factura" | "nc" | "nd",
  clienteId: string,
) {
  await requireRole(["admin", "ventas"]);
  const c = await db.query.clientes.findFirst({
    where: eq(clientes.id, clienteId),
  });
  if (!c) throw new Error("Elegí un cliente.");
  const letra = c.condicionIva === "responsable_inscripto" ? "A" : "B",
    cbte =
      tipo === "factura"
        ? letra === "A"
          ? 1
          : 6
        : tipo === "nc"
          ? letra === "A"
            ? 3
            : 8
          : letra === "A"
            ? 2
            : 7,
    pv = puntoVentaSistema();
  return {
    puntoVenta: pv,
    numero: (await feCompUltimoAutorizado(pv, cbte)) + 1,
  };
}
