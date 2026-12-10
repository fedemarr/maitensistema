"use server";
import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { proveedores } from "@/db/schema";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";
import { proveedorInput, type ProveedorInput } from "./schema";
export type ActionResult =
  { ok: true; id: string } | { ok: false; error: string };
export async function guardarProveedor(
  input: ProveedorInput,
  id?: string,
): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]),
    p = proveedorInput.safeParse(input);
  if (!p.success)
    return { ok: false, error: p.error.issues.map((i) => i.message).join(" ") };
  const d = p.data;
  try {
    const dup = await db
      .select({ id: proveedores.id })
      .from(proveedores)
      .where(
        and(
          sql`regexp_replace(${proveedores.cuit}, '\D','','g')=${d.cuit}`,
          id ? sql`${proveedores.id}<>${id}` : undefined,
        ),
      )
      .limit(1);
    if (dup.length)
      return { ok: false, error: "Ya existe un proveedor con ese CUIT." };
    let pid = id;
    if (id) {
      await db.update(proveedores).set(d).where(eq(proveedores.id, id));
    } else {
      const [r] = await db.insert(proveedores).values(d).returning();
      pid = r.id;
    }
    await registrarAuditoria({
      actorId: user.id,
      accion: id ? "editar" : "crear",
      entidad: "proveedor",
      entidadId: pid!,
      datos: d,
    });
    revalidatePath("/proveedores", "layout");
    return { ok: true, id: pid! };
  } catch {
    return {
      ok: false,
      error: "No se pudo guardar. Revisá que el CUIT no esté repetido.",
    };
  }
}
export async function toggleProveedorActivo(
  id: string,
  activo: boolean,
): Promise<ActionResult> {
  const u = await requireRole(["admin", "ventas"]);
  await db.update(proveedores).set({ activo }).where(eq(proveedores.id, id));
  await registrarAuditoria({
    actorId: u.id,
    accion: "editar",
    entidad: "proveedor",
    entidadId: id,
    datos: { activo },
  });
  revalidatePath("/proveedores", "layout");
  return { ok: true, id };
}
export async function eliminarProveedor(id: string): Promise<ActionResult> {
  return toggleProveedorActivo(id, false);
}
export async function maestrosProveedor() {
  await requireRole(["admin", "ventas"]);
  const { rubros, planCuentas } = await import("@/db/schema");
  const [r, p] = await Promise.all([
    db.select().from(rubros),
    db.select().from(planCuentas),
  ]);
  return { rubros: r, plan: p };
}
