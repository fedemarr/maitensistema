"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import {
  auditoria,
  configuracionStock,
  lotes,
  motivosAjuste,
  productos,
} from "@/db/schema";
import { requireRole } from "@/lib/auth";
import {
  configuracionInput,
  fechaStock,
  type ConteoInput,
  type LineasInput,
} from "./schema";
import {
  iniciarConteo,
  guardarConteo,
  confirmarConteo,
  descartarConteo,
} from "./operaciones";
import { consistenciaStock, historialStock } from "./queries";

export async function cargarConteo(id:string){
  const u=await requireRole(["admin","ventas"]);
  const c=(await historialStock()).find(c=>c.id===z.uuid().parse(id));
  if(!c||c.estado!=="BORRADOR"||(c.usuarioId!==u.id&&u.rol!=="admin"))throw Error("No se puede abrir este conteo.");
  return c;
}

function refrescar() {
  for (const p of [
    "/stock",
    "/",
    "/movimientos",
    "/consignaciones",
    "/finanzas",
    "/finanzas/resultados",
  ])
    revalidatePath(p);
}
async function ejecutar(
  fn: (actor: string, admin: boolean) => Promise<unknown>,
  soloAdmin = false,
) {
  const u = await requireRole(soloAdmin ? ["admin"] : ["admin", "ventas"]);
  try {
    const data = await fn(u.id, u.rol === "admin");
    refrescar();
    return { ok: true as const, data };
  } catch (e) {
    return {
      ok: false as const,
      error:
        e instanceof z.ZodError
          ? e.issues[0]?.message
          : e instanceof Error
            ? e.message
            : "No se pudo guardar.",
    };
  }
}
export async function nuevoConteo(d: ConteoInput) {
  return ejecutar((actor) => iniciarConteo(d, actor), d.tipo === "APERTURA");
}
export async function guardarBorrador(id: string, d: LineasInput) {
  return ejecutar((a, admin) => guardarConteo(z.uuid().parse(id), d, a, admin));
}
export async function confirmar(id: string) {
  return ejecutar((a, admin) => confirmarConteo(z.uuid().parse(id), a, admin));
}
export async function descartar(id: string) {
  return ejecutar((a, admin) => descartarConteo(z.uuid().parse(id), a, admin));
}
export async function guardarConfiguracion(
  d: z.infer<typeof configuracionInput>,
  prods: { id: string; minimo: number; vida: number | null }[],
) {
  return ejecutar(async (actor) => {
    const c = configuracionInput.parse(d),
      ps = z
        .array(
          z.object({
            id: z.uuid(),
            minimo: z.number().int().min(0).max(100000000),
            vida: z.number().int().min(1).max(1200).nullable(),
          }),
        )
        .parse(prods);
    await db.transaction(async (tx) => {
      await tx
        .insert(configuracionStock)
        .values({ id: 1, ...c })
        .onConflictDoUpdate({ target: configuracionStock.id, set: c });
      for (const p of ps)
        await tx
          .update(productos)
          .set({ stockMinimo: p.minimo, vidaUtilMeses: p.vida })
          .where(eq(productos.id, p.id));
      await tx
        .insert(auditoria)
        .values({
          actorId: actor,
          accion: "editar",
          entidad: "configuracion-stock",
          datos: JSON.stringify({ c, ps }),
        });
    });
  }, true);
}
export async function corregirFechas(d: {
  id: string;
  elaboracion: string;
  vencimiento: string;
  motivo: string;
}) {
  return ejecutar(async (actor) => {
    const p = z
      .object({
        id: z.uuid(),
        elaboracion: fechaStock,
        vencimiento: fechaStock,
        motivo: z.string().trim().min(3).max(2000),
      })
      .refine(
        (v) => v.vencimiento >= v.elaboracion,
        "El vencimiento no puede ser anterior a la elaboración.",
      )
      .parse(d);
    await db.transaction(async (tx) => {
      const [antes] = await tx
        .select()
        .from(lotes)
        .where(eq(lotes.id, p.id))
        .for("update");
      if (!antes) throw Error("Lote no encontrado.");
      await tx
        .update(lotes)
        .set({
          fechaElaboracion: p.elaboracion,
          fechaVencimiento: p.vencimiento,
          vencimientoOrigen: "EDITADO",
          vencimientoMotivo: p.motivo,
        })
        .where(eq(lotes.id, p.id));
      await tx
        .insert(auditoria)
        .values({
          actorId: actor,
          accion: "editar",
          entidad: "lote",
          entidadId: p.id,
          datos: JSON.stringify({ antes, despues: p }),
        });
    });
  }, true);
}
export async function guardarMotivo(d: {
  id?: string;
  nombre: string;
  activo: boolean;
  tratamiento: string;
}) {
  return ejecutar(async (actor) => {
    const p = z
      .object({
        id: z.uuid().optional(),
        nombre: z.string().trim().min(3).max(100),
        activo: z.boolean(),
        tratamiento: z.enum(["FALTANTE_SOBRANTE", "BAJA", "APERTURA"]),
      })
      .parse(d);
    if (/muestra|tester|regalo/i.test(p.nombre))
      throw Error("Muestras, testers y regalos se registran en Movimientos.");
    await db.transaction(async (tx) => {
      if (p.id) {
        const [antes] = await tx
          .select()
          .from(motivosAjuste)
          .where(eq(motivosAjuste.id, p.id));
        if (!antes) throw Error("Motivo inexistente.");
        if (antes.nombre === "Vencido" || antes.tratamiento === "APERTURA")
          throw Error("Este motivo del sistema no se modifica.");
        await tx
          .update(motivosAjuste)
          .set({ nombre: p.nombre, activo: p.activo })
          .where(eq(motivosAjuste.id, p.id));
      } else {
        if (p.tratamiento === "APERTURA")
          throw Error("Usá la apertura del sistema.");
        await tx.insert(motivosAjuste).values(p);
      }
      await tx
        .insert(auditoria)
        .values({
          actorId: actor,
          accion: "editar",
          entidad: "motivo-ajuste",
          datos: JSON.stringify(p),
        });
    });
  }, true);
}
export async function verificarStock() {
  await requireRole(["admin"]);
  const filas = await consistenciaStock();
  return {
    ok: true as const,
    revisados: filas.length,
    diferencias: filas.filter((f) => f.diferencia !== 0),
  };
}
export async function setStockMinimo() {
  return {
    ok: false as const,
    error: "El mínimo se configura en Stock → Configuración.",
  };
}
