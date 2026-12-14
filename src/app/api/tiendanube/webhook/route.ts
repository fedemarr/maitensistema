import { NextResponse, type NextRequest } from "next/server";

import {
  anotarEventoIntegracion,
  procesarPedido,
  verificarFirma,
} from "@/features/tiendanube/webhook";

export const dynamic = "force-dynamic";
// Trae el pedido a Tiendanube + varias consultas a la base: puede pasar los
// 10s por defecto del plan Hobby, sobre todo en cold start.
export const maxDuration = 60;

/**
 * Webhook de Tiendanube (order/created, order/paid, order/cancelled). Verifica
 * la firma HMAC y procesa el pedido; cada pedido queda registrado en
 * `pedidos_tiendanube` con su resultado. Ante error real responde 500 para que
 * Tiendanube reintente (la idempotencia la maneja procesarPedido); igual el
 * control diario recupera lo que no haya entrado.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const firma = req.headers.get("x-linkedstore-hmac-sha256");

  if (!verificarFirma(raw, firma)) {
    await anotarEventoIntegracion("firmaInvalida", {}).catch(() => {});
    return new NextResponse("firma inválida", { status: 401 });
  }

  let payload: { event?: string; id?: number };
  try {
    payload = JSON.parse(raw);
  } catch {
    return new NextResponse("body inválido", { status: 400 });
  }

  await anotarEventoIntegracion("ultimoWebhook", {
    evento: payload.event ?? null,
    pedidoId: payload.id ?? null,
  }).catch(() => {});

  if (!payload.id || !payload.event?.startsWith("order/")) {
    return NextResponse.json({ ok: true, ignored: payload.event ?? null });
  }

  try {
    const r = await procesarPedido(payload.id, `webhook:${payload.event}`);
    if (!r.ok) {
      console.error("webhook tiendanube:", r.error);
      return new NextResponse(r.error, { status: 500 });
    }
    return NextResponse.json({ ok: true, resultado: r.resultado });
  } catch (e) {
    console.error("webhook tiendanube:", e);
    return new NextResponse("error", { status: 500 });
  }
}
