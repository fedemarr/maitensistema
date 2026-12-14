"use server";


import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { db } from "@/db";
import {
  ccMovimientos,
  consignaciones,
  movimientoItemLotes,
  movimientoItems,
  movimientos,
  productos,
  stockLotes,
} from "@/db/schema";
import { facturaDeMovimiento } from "@/features/afip/queries";
import { completarPrecio, renglonNeto } from "@/features/afip/importes";
import { llevaFacturacion } from "@/features/afip/schema";
import { generarAsientoMovimiento } from "@/features/finanzas/lib/posting";
import { asientoLineas, asientos } from "@/db/schema";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";
import { round2 } from "@/lib/stock";
import { tomarFefo, bloquearStock } from "@/features/stock/fefo";
import { configuracionStock, lotes } from "@/db/schema";
import { hoyStock } from "@/features/stock/schema";
import {
  reglaDe,
  TIPO_LABEL,
  type MovimientoInput,
  type Regla,
  type TipoManual,
} from "./schema";
import { transaccion, type Tx } from "./lib/tx";
import {
  crearMovimientoComo,
  revalidar,
  type ActionResult,
} from "./lib/crear";

export type { ActionResult };

/** Tipos que solo tocan depósito (sin consignación) — los únicos editables
 * con recálculo por ahora (adenda v1.3 §2.1, alcance acotado). */
const EDITABLES_CON_RECALCULO = new Set<TipoManual>([
  "venta",
  "canje",
  "presentacion",
  "regalo",
  "rotura",
  "sorteo",
  "tester",
  "co_branding",
  "influencer",
  "prueba",
  "ajuste",
]);

export async function crearMovimiento(
  input: MovimientoInput,
): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);
  const res = await crearMovimientoComo(input, user.id);
  if (res.ok) {
    // Cambió el stock: empujarlo a Tiendanube después de responder.
    after(async () => {
      const { sincronizarStockSeguro } =
        await import("@/features/tiendanube/sync");
      await sincronizarStockSeguro();
    });
  }
  return res;
}

/**
 * Reversa stock/consignaciones/CC/asiento de un movimiento vigente sin
 * factura. No borra los ítems (quedan como registro histórico de lo que
 * tenía) — eso lo maneja el llamador según corresponda (editar los
 * reemplaza, anular los deja como están).
 */
async function reversarEfectos(
  tx: Tx,
  movimientoId: string,
  tipoOriginal: TipoManual,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const cobros = await tx.execute(
    sql`select 1 from tesoreria_imputaciones i join documentos_tesoreria d on d.id=i.documento_id where i.movimiento_id=${movimientoId} and d.estado='confirmado' limit 1`,
  );
  if (cobros.length)
    return {
      ok: false,
      error:
        "La venta tiene recibos imputados. Anulá o reimputá los recibos antes de corregirla.",
    };
  const regla = reglaDe(tipoOriginal);
  const items = await tx
    .select({
      id: movimientoItems.id,
      productoId: movimientoItems.productoId,
      consignacionId: movimientoItems.consignacionId,
      cantidad: movimientoItems.cantidad,
    })
    .from(movimientoItems)
    .where(eq(movimientoItems.movimientoId, movimientoId));

  for (const it of items) {
    const tomas = await tx
      .select({
        loteId: movimientoItemLotes.loteId,
        cantidad: movimientoItemLotes.cantidad,
      })
      .from(movimientoItemLotes)
      .where(eq(movimientoItemLotes.itemId, it.id));

    if (regla.consig === "entregar") {
      const cons = await tx.query.consignaciones.findMany({
        where: eq(consignaciones.movimientoOrigenId, movimientoId),
      });
      if (cons.some((c) => c.vendidas > 0 || c.devueltas > 0)) {
        return {
          ok: false,
          error:
            "No se puede editar/anular: parte de esta consignación ya se vendió o devolvió.",
        };
      }
      for (const c of cons)
        await tx.delete(consignaciones).where(eq(consignaciones.id, c.id));
      for (const t of tomas) {
        await tx
          .update(stockLotes)
          .set({
            unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} + ${t.cantidad}`,
          })
          .where(
            and(
              eq(stockLotes.productoId, it.productoId),
              eq(stockLotes.loteId, t.loteId),
            ),
          );
      }
    } else if (regla.consig === "vender" && it.consignacionId) {
      const total = tomas.reduce((a, t) => a + t.cantidad, 0);
      await tx
        .update(consignaciones)
        .set({ vendidas: sql`${consignaciones.vendidas} - ${total}` })
        .where(eq(consignaciones.id, it.consignacionId));
    } else if (regla.consig === "devolver" && it.consignacionId) {
      const total = tomas.reduce((a, t) => a + t.cantidad, 0);
      await tx
        .update(consignaciones)
        .set({ devueltas: sql`${consignaciones.devueltas} - ${total}` })
        .where(eq(consignaciones.id, it.consignacionId));
      for (const t of tomas) {
        await tx
          .update(stockLotes)
          .set({
            unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} - ${t.cantidad}`,
          })
          .where(
            and(
              eq(stockLotes.productoId, it.productoId),
              eq(stockLotes.loteId, t.loteId),
            ),
          );
      }
    } else if (
      regla.deposito === "resta" ||
      (regla.deposito === "ajuste" && it.cantidad < 0)
    ) {
      for (const t of tomas) {
        await tx
          .update(stockLotes)
          .set({
            unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} + ${t.cantidad}`,
          })
          .where(
            and(
              eq(stockLotes.productoId, it.productoId),
              eq(stockLotes.loteId, t.loteId),
            ),
          );
      }
    } else if (regla.deposito === "ajuste" && it.cantidad > 0) {
      for (const t of tomas) {
        await tx
          .update(stockLotes)
          .set({
            unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} - ${t.cantidad}`,
          })
          .where(
            and(
              eq(stockLotes.productoId, it.productoId),
              eq(stockLotes.loteId, t.loteId),
            ),
          );
      }
    }
  }

  await tx
    .delete(ccMovimientos)
    .where(eq(ccMovimientos.movimientoId, movimientoId));
  const asientosViejos = await tx
    .select({ id: asientos.id })
    .from(asientos)
    .where(eq(asientos.movimientoId, movimientoId));
  for (const a of asientosViejos) {
    await tx.delete(asientoLineas).where(eq(asientoLineas.asientoId, a.id));
    await tx.delete(asientos).where(eq(asientos.id, a.id));
  }

  return { ok: true };
}

/**
 * Anula un movimiento sin factura: reversa stock/consignaciones/asiento y
 * lo marca "anulado" (no se borra, queda trazable — adenda v1.3 §2.3).
 */
export async function anularMovimiento(id: string): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);

  const mov = await db.query.movimientos.findFirst({
    where: eq(movimientos.id, id),
  });
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if(mov.tipo === "ajuste" || mov.conteoId) return {ok:false,error:"Este movimiento se corrige con otro conteo en Stock."};
  if (mov.tipo === "produccion") {
    return {
      ok: false,
      error: "Este movimiento sale de una orden de producción. Anulá la orden.",
    };
  }
  if (mov.estado !== "vigente") {
    return {
      ok: false,
      error: "Este movimiento ya está anulado o tiene nota de crédito.",
    };
  }
  const factura = await facturaDeMovimiento(id);
  if (factura) {
    return {
      ok: false,
      error:
        "Este movimiento tiene factura emitida — no se puede anular. Emití una nota de crédito.",
    };
  }

  const result = await transaccion(async (tx) => {
    await bloquearStock(tx);
    const rev = await reversarEfectos(tx, id, mov.tipo as TipoManual);
    if (!rev.ok) return rev;
    await tx
      .update(movimientos)
      .set({ estado: "anulado" })
      .where(eq(movimientos.id, id));
    return { ok: true as const };
  });
  if (!result.ok) return result;

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "movimiento",
    entidadId: id,
    datos: { accion: "anular", tipo: mov.tipo },
  });

  revalidar();
  revalidatePath(`/movimientos/${id}`);
  return { ok: true, id };
}

export type EditarMovimientoInput = {
  fecha: string;
  tipo: TipoManual;
  clienteId: string;
  medioPago?: string | null;
  loteId?: string | null;
  observaciones?: string | null;
  items: {
    productoId: string;
    cantidad: number;
    precioNeto?: number;
    precioBruto?: number;
    precioAncla?: "bruto" | "neto";
  }[];
};

/**
 * Edita un movimiento sin factura, con recálculo de stock/FIFO/costo
 * (adenda v1.3 §2.1). Acotado por ahora a tipos que no tocan consignaciones
 * (venta, canje, ajuste, etc.) — venta_consignacion/consignacion/devolución
 * se anulan y se cargan de nuevo.
 */
export async function editarMovimiento(
  id: string,
  input: EditarMovimientoInput,
): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);

  const mov = await db.query.movimientos.findFirst({
    where: eq(movimientos.id, id),
  });
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if(mov.tipo === "ajuste" || mov.conteoId) return {ok:false,error:"Este movimiento se corrige con otro conteo en Stock."};
  if (mov.tipo === "produccion") {
    return {
      ok: false,
      error: "Este movimiento sale de producción, no se edita acá.",
    };
  }
  if (mov.estado !== "vigente") {
    return { ok: false, error: "Este movimiento no está vigente." };
  }
  const factura = await facturaDeMovimiento(id);
  if (factura) {
    return {
      ok: false,
      error:
        "Este movimiento tiene factura emitida — lo que está en la factura no se puede editar. Emití una nota de crédito.",
    };
  }

  if(String(input.tipo) === "ajuste")return {ok:false,error:"Los ajustes se hacen contando desde Stock."};
  const oldTipo = mov.tipo as TipoManual;
  if (
    !EDITABLES_CON_RECALCULO.has(oldTipo) ||
    !EDITABLES_CON_RECALCULO.has(input.tipo)
  ) {
    return {
      ok: false,
      error:
        "Este tipo de movimiento (consignación) todavía no se edita acá — anulalo y cargá uno nuevo.",
    };
  }
  if ((input.tipo === "ajuste") !== (oldTipo === "ajuste")) {
    return {
      ok: false,
      error:
        "No se puede convertir un ajuste en otro tipo de movimiento (ni al revés).",
    };
  }

  const regla: Regla = reglaDe(input.tipo);
  if (regla.tercero === "cliente_req" && !input.clienteId) {
    return { ok: false, error: "Este tipo de movimiento requiere un cliente." };
  }
  if (regla.pideMedioPago && !input.medioPago) {
    return { ok: false, error: "La venta requiere un medio de pago." };
  }
  if (!input.items.length)
    return { ok: false, error: "Agregá al menos un ítem." };
  for (const it of input.items) {
    if (input.tipo === "ajuste") {
      if (it.cantidad === 0)
        return { ok: false, error: "La cantidad del ajuste no puede ser 0." };
    } else if (it.cantidad <= 0) {
      return { ok: false, error: "Las cantidades deben ser mayores a 0." };
    }
  }
  if (
    input.tipo === "ajuste" &&
    input.items.some((i) => i.cantidad > 0) &&
    !input.loteId
  ) {
    return {
      ok: false,
      error: "Un ajuste que suma stock necesita indicar el lote.",
    };
  }

  const antes = {
    fecha: mov.fecha,
    tipo: TIPO_LABEL[oldTipo],
    clienteId: mov.clienteId,
    medioPago: mov.medioPago,
    observaciones: mov.observaciones,
  };

  const result = await transaccion(async (tx) => {
    await bloquearStock(tx);
    const rev = await reversarEfectos(tx, id, oldTipo);
    if (!rev.ok) return rev;

    await tx
      .delete(movimientoItems)
      .where(eq(movimientoItems.movimientoId, id));

    await tx
      .update(movimientos)
      .set({
        fecha: input.fecha,
        tipo: input.tipo,
        clienteId: input.clienteId || null,
        medioPago: regla.pideMedioPago ? (input.medioPago as never) : null,
        observaciones: input.observaciones || null,
        // Adenda v1.5: si deja de ser venta, no lleva estado; si pasa a serlo, nace pendiente
        // (una venta editable nunca tiene comprobante: conserva pendiente / sin comprobante).
        estadoFacturacion: llevaFacturacion(input.tipo)
          ? (mov.estadoFacturacion ?? "pendiente")
          : null,
      })
      .where(eq(movimientos.id, id));

    let totalCredito = 0;
    for (const it of input.items) {
      const prod = await tx.query.productos.findFirst({
        where: eq(productos.id, it.productoId),
        columns: { ppp: true, nombre: true, esInsumo: true },
      });
      if (!prod || prod.esInsumo)
        return { ok: false as const, error: "Ítem con producto inválido." };
      const ppp = Number(prod.ppp);
      const abs = Math.abs(it.cantidad);
      const tomasLote: { loteId: string; cantidad: number }[] = [];

      if (
        regla.deposito === "resta" ||
        (regla.deposito === "ajuste" && it.cantidad < 0)
      ) {
        const { tomas, faltante } = await tomarFefo(tx, it.productoId, abs);
        if (faltante > 0) {
          return {
            ok: false as const,
            error: `Stock insuficiente en depósito de "${prod.nombre}" (faltan ${faltante}).`,
          };
        }
        for (const t of tomas) {
          await tx
            .update(stockLotes)
            .set({
              unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} - ${t.cantidad}`,
            })
            .where(
              and(
                eq(stockLotes.productoId, it.productoId),
                eq(stockLotes.loteId, t.loteId),
              ),
            );
          tomasLote.push(t);
        }
      } else if (regla.deposito === "ajuste" && it.cantidad > 0) {
        const existe = await tx
          .select({ u: stockLotes.unidadesEnDeposito })
          .from(stockLotes)
          .where(
            and(
              eq(stockLotes.productoId, it.productoId),
              eq(stockLotes.loteId, input.loteId!),
            ),
          );
        if (existe.length) {
          await tx
            .update(stockLotes)
            .set({
              unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} + ${abs}`,
            })
            .where(
              and(
                eq(stockLotes.productoId, it.productoId),
                eq(stockLotes.loteId, input.loteId!),
              ),
            );
        } else {
          await tx
            .insert(stockLotes)
            .values({
              productoId: it.productoId,
              loteId: input.loteId!,
              unidadesEnDeposito: abs,
            });
        }
        tomasLote.push({ loteId: input.loteId!, cantidad: abs });
      }

      const p = completarPrecio({
        precioNeto: it.precioNeto,
        precioBruto: it.precioBruto,
        ancla: it.precioAncla,
      });
      const ing =
        regla.impacto === "ingreso" ? renglonNeto({ cantidad: abs, ...p }) : 0;
      if (regla.pidePrecio && input.medioPago !== "efectivo")
        totalCredito += ing;
      let costo = 0;
      if (regla.generaCosto) {
        if (
          regla.deposito === "resta" ||
          (regla.deposito === "ajuste" && it.cantidad < 0) ||
          regla.impacto === "co_branding"
        ) {
          costo = round2(abs * ppp);
        }
      }

      const [item] = await tx
        .insert(movimientoItems)
        .values({
          movimientoId: id,
          productoId: it.productoId,
          cantidad: it.cantidad,
          precioNeto: regla.pidePrecio ? String(p.precioNeto) : null,
          precioBruto: regla.pidePrecio ? String(p.precioBruto) : null,
          precioAncla: p.ancla,
          ingresoNeto: String(ing),
          costo: String(costo),
          consignacionId: null,
        })
        .returning({ id: movimientoItems.id });

      for (const t of tomasLote) {
        await tx
          .insert(movimientoItemLotes)
          .values({ itemId: item.id, loteId: t.loteId, cantidad: t.cantidad });
      }
    }

    // La CC (venta a crédito) la arma generarAsientoMovimiento: solo si la venta
    // ya tiene comprobante (adenda v1.12 §4, D-87).
    void totalCredito;

    await generarAsientoMovimiento(tx, id, user.id);

    return { ok: true as const };
  });
  if (!result.ok) return result;

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "movimiento",
    entidadId: id,
    datos: {
      antes,
      despues: {
        fecha: input.fecha,
        tipo: TIPO_LABEL[input.tipo],
        clienteId: input.clienteId || null,
        medioPago: input.medioPago,
        observaciones: input.observaciones,
      },
      items: input.items.length,
    },
  });

  revalidar();
  revalidatePath(`/movimientos/${id}`);
  return { ok: true, id };
}

/**
 * Edita medio de pago / observaciones — siempre disponible, incluso con
 * factura emitida (no es parte del comprobante, adenda v1.3 §2.2).
 */
export async function editarCamposLibres(
  id: string,
  input: { medioPago?: string | null; observaciones?: string | null },
): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);
  const mov = await db.query.movimientos.findFirst({
    where: eq(movimientos.id, id),
  });
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if(mov.tipo === "ajuste" || mov.conteoId) return {ok:false,error:"Este movimiento se corrige con otro conteo en Stock."};
  if (mov.estado === "anulado")
    return { ok: false, error: "Este movimiento está anulado." };

  await db
    .update(movimientos)
    .set({
      medioPago: (input.medioPago as never) ?? mov.medioPago,
      observaciones: input.observaciones ?? null,
    })
    .where(eq(movimientos.id, id));

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "movimiento",
    entidadId: id,
    datos: {
      antes: { medioPago: mov.medioPago, observaciones: mov.observaciones },
      despues: input,
    },
  });

  revalidar();
  revalidatePath(`/movimientos/${id}`);
  return { ok: true, id };
}

/**
 * Reasigna un ítem a otro lote con stock (trazabilidad interna, no fiscal
 * — solo admin, adenda v1.3 §2). Acotado a ítems que tomaron de un único
 * lote; si tomó de varios, no se puede reasignar desde acá.
 */
export async function reasignarLote(
  itemId: string,
  nuevoLoteId: string,
): Promise<ActionResult> {
  const user = await requireRole(["admin"]);
  const [cfg] = await db.select().from(configuracionStock);
  const [destino] = await db.select().from(lotes).where(eq(lotes.id,nuevoLoteId));
  if(cfg?.vencidoBloquea && destino?.fechaVencimiento && destino.fechaVencimiento < hoyStock()) return {ok:false,error:"El lote está vencido."};
  const item = await db.query.movimientoItems.findFirst({
    where: eq(movimientoItems.id, itemId),
  });
  if (!item) return { ok: false, error: "No encontré el ítem." };
  const origenItem = await db.query.movimientos.findFirst({where:eq(movimientos.id,item.movimientoId)});
  if(origenItem?.tipo === "ajuste" || origenItem?.conteoId)return {ok:false,error:"Un ajuste no se reasigna; registrá otro conteo."};

  const tomas = await db
    .select({
      id: movimientoItemLotes.id,
      loteId: movimientoItemLotes.loteId,
      cantidad: movimientoItemLotes.cantidad,
    })
    .from(movimientoItemLotes)
    .where(eq(movimientoItemLotes.itemId, itemId));
  if (tomas.length !== 1) {
    return {
      ok: false,
      error:
        "Este ítem tomó stock de varios lotes — no se puede reasignar desde acá.",
    };
  }
  const toma = tomas[0];
  if (toma.loteId === nuevoLoteId) return { ok: true, id: item.movimientoId };

  try {
    await db.transaction(async (tx) => {
    await bloquearStock(tx);
      await tx
        .update(stockLotes)
        .set({
          unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} + ${toma.cantidad}`,
        })
        .where(
          and(
            eq(stockLotes.productoId, item.productoId),
            eq(stockLotes.loteId, toma.loteId),
          ),
        );

      const existe = await tx
        .select({ u: stockLotes.unidadesEnDeposito })
        .from(stockLotes)
        .where(
          and(
            eq(stockLotes.productoId, item.productoId),
            eq(stockLotes.loteId, nuevoLoteId),
          ),
        );
      if (existe.length) {
        if (existe[0].u < toma.cantidad) {
          throw new Error("No hay stock suficiente en el lote de destino.");
        }
        await tx
          .update(stockLotes)
          .set({
            unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} - ${toma.cantidad}`,
          })
          .where(
            and(
              eq(stockLotes.productoId, item.productoId),
              eq(stockLotes.loteId, nuevoLoteId),
            ),
          );
      } else {
        throw new Error("El lote de destino no tiene stock de este producto.");
      }

      await tx
        .update(movimientoItemLotes)
        .set({ loteId: nuevoLoteId })
        .where(eq(movimientoItemLotes.id, toma.id));
    });
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "No se pudo reasignar el lote.",
    };
  }

  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "movimiento",
    entidadId: item.movimientoId,
    datos: {
      accion: "reasignar_lote",
      itemId,
      loteAnterior: toma.loteId,
      loteNuevo: nuevoLoteId,
    },
  });

  revalidar();
  revalidatePath(`/movimientos/${item.movimientoId}`);
  return { ok: true, id: item.movimientoId };
}

export async function eliminarMovimiento(id: string): Promise<ActionResult> {
  await requireRole(["admin"]);
  const mov = await db.query.movimientos.findFirst({
    where: eq(movimientos.id, id),
  });
  if (!mov) return { ok: false, error: "No encontré el movimiento." };
  if(mov.tipo === "ajuste" || mov.conteoId) return {ok:false,error:"Este movimiento se corrige con otro conteo en Stock."};
  if (mov.tipo === "produccion") {
    return {
      ok: false,
      error: "Este movimiento sale de una orden de producción. Anulá la orden.",
    };
  }
  return {
    ok: false,
    error:
      "Eliminar movimientos manuales todavía no está implementado en Fase 4.",
  };
}
