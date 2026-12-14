import { NextResponse, type NextRequest } from "next/server";

import { sincronizarStock } from "@/features/tiendanube/sync";
import { controlarPedidos } from "@/features/tiendanube/webhook";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Cron diario (Vercel manda `Authorization: Bearer ${CRON_SECRET}`):
 * 1) controla los pedidos de los últimos 60 días contra la tienda y carga los
 *    que falten (webhook perdido); 2) sincroniza el stock hacia Tiendanube.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return new NextResponse("no autorizado", { status: 401 });
  }

  let control: unknown = null;
  try {
    control = await controlarPedidos(60, "control_diario");
  } catch (e) {
    console.error("control pedidos tiendanube:", e);
    control = { error: e instanceof Error ? e.message : String(e) };
  }

  try {
    const r = await sincronizarStock();
    return NextResponse.json({ ok: true, control, ...r });
  } catch (e) {
    console.error("sync tiendanube:", e);
    return new NextResponse(
      e instanceof Error ? e.message : "error",
      { status: 500 },
    );
  }
}
