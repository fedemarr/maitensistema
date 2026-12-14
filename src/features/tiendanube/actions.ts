"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { db } from "@/db";
import { integraciones, pedidosTiendanube } from "@/db/schema";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";
import { siteUrl } from "@/lib/url";
import {
  createWebhook,
  deleteWebhook,
  listWebhooks,
} from "./api";
import { credencialesTN, PROVEEDOR } from "./queries";
import { sincronizarStock } from "./sync";
import { controlarPedidos, procesarPedido } from "./webhook";

export type ActionResult = { ok: true; msg?: string } | { ok: false; error: string };

/** created: entra la venta · paid: se actualiza el pago · cancelled: avisa para anular. */
const EVENTOS = ["order/created", "order/paid", "order/cancelled"];

/** (Re)registra los webhooks de pedidos en Tiendanube. */
export async function registrarWebhooks(): Promise<ActionResult> {
  await requireRole(["admin"]);
  const cred = await credencialesTN();
  if (!cred) return { ok: false, error: "La integración no está conectada." };

  const base = await siteUrl();
  const url = `${base}/api/tiendanube/webhook`;

  try {
    const actuales = await listWebhooks(cred.storeId, cred.token);
    for (const w of actuales) {
      if (w.url.includes("/api/tiendanube/webhook")) {
        await deleteWebhook(cred.storeId, cred.token, w.id);
      }
    }
    for (const ev of EVENTOS) {
      await createWebhook(cred.storeId, cred.token, ev, url);
    }
    revalidatePath("/config/integraciones");
    return { ok: true, msg: `Webhooks registrados (${EVENTOS.join(", ")}).` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Dispara una sincronización de stock manual. */
export async function sincronizarAhora(): Promise<ActionResult> {
  await requireRole(["admin"]);
  try {
    const r = await sincronizarStock();
    revalidatePath("/config/integraciones");
    return {
      ok: true,
      msg: `Sync: ${r.actualizados} variantes actualizadas, ${r.sinMatch} sin match, ${r.errores} errores.`,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Desconecta la integración (borra el token guardado). */
export async function desconectarTN(): Promise<ActionResult> {
  const user = await requireRole(["admin"]);
  await db
    .update(integraciones)
    .set({ estado: "desconectado", accessToken: null, storeId: null })
    .where(eq(integraciones.proveedor, PROVEEDOR));
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "integracion",
    datos: { proveedor: PROVEEDOR, accion: "desconectar" },
  });
  revalidatePath("/config/integraciones");
  return { ok: true, msg: "Integración desconectada." };
}

const revalidarPedidos = () => {
  revalidatePath("/tiendanube");
  revalidatePath("/movimientos");
  revalidatePath("/");
};

/** Vuelve a intentar un pedido (p. ej. después de cargar el SKU que faltaba). */
export async function reprocesarPedido(orderId: string): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);
  if (!/^\d{1,15}$/.test(orderId)) return { ok: false, error: "Pedido inválido." };
  const r = await procesarPedido(Number(orderId), "manual");
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "pedido_tiendanube",
    datos: { orderId, resultado: r.ok ? r.resultado : r.error },
  });
  revalidarPedidos();
  if (!r.ok) return { ok: false, error: r.error };
  const msg: Record<string, string> = {
    cargado: "Pedido cargado como venta.",
    cargado_con_aviso: "Pedido cargado como venta, con avisos.",
    sin_cargar: "Sigue sin poder cargarse: revisá los avisos.",
    cancelado: "El pedido está cancelado en Tienda Nube.",
    error: "Error al procesar.",
  };
  return { ok: true, msg: msg[r.resultado] };
}

/** Controla ya los pedidos de los últimos 60 días contra la tienda. */
export async function controlarPedidosAhora(): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);
  try {
    const r = await controlarPedidos(60, "manual");
    await registrarAuditoria({
      actorId: user.id,
      accion: "editar",
      entidad: "integracion",
      datos: { proveedor: PROVEEDOR, accion: "controlar_pedidos", ...r },
    });
    revalidarPedidos();
    return {
      ok: true,
      msg: `Tienda Nube tiene ${r.enTienda} pedidos en 60 días · ${r.nuevos} faltaban y se procesaron · ${r.procesados - r.nuevos} actualizados · ${r.errores} con error.`,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Da por revisados los avisos de un pedido (salen de Inicio; vuelven si cambian). */
export async function marcarPedidoRevisado(id: string): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "Pedido inválido." };
  await db
    .update(pedidosTiendanube)
    .set({ revisadoPor: user.id, revisadoEn: new Date() })
    .where(eq(pedidosTiendanube.id, id));
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "pedido_tiendanube",
    entidadId: id,
    datos: { accion: "revisado" },
  });
  revalidarPedidos();
  return { ok: true, msg: "Marcado como revisado." };
}
