import { NextResponse } from "next/server";

import { novedadesDe } from "@/features/sugerencias/queries";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Campanita: reportes con novedades para el usuario conectado. Es un GET
 * (no una Server Action) para no hacer cola con las acciones del usuario. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ novedades: [] }, { status: 401 });
  const novedades = await novedadesDe(user.id, user.rol);
  return NextResponse.json({ novedades });
}
