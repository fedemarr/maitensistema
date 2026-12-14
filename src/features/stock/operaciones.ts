import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditoria,
  conteosStock,
  conteoLineas,
  consignaciones,
  lotes,
  motivosAjuste,
  movimientoItems,
  movimientoItemLotes,
  movimientos,
  productos,
  stockLotes,
} from "@/db/schema";
import { insertarAsiento, type Tx } from "@/features/finanzas/lib/posting";
import { round2 } from "@/lib/stock";
import { bloquearStock } from "./fefo";
import {
  conteoInput,
  hoyStock,
  lineasInput,
  type ConteoInput,
  type LineasInput,
} from "./schema";

async function audit(
  tx: Tx,
  actorId: string,
  entidadId: string,
  datos: unknown,
) {
  await tx
    .insert(auditoria)
    .values({
      actorId,
      accion: "crear",
      entidad: "conteo-stock",
      entidadId,
      datos: JSON.stringify(datos),
    });
}
export async function iniciarConteo(dato: ConteoInput, usuarioId: string) {
  const d = conteoInput.parse(dato);
  if (d.fecha > hoyStock()) throw Error("La fecha no puede ser futura.");
  if (d.tipo !== "DEPOSITO" && !d.productoId) throw Error("Elegí el producto.");
  if (["LOTE", "APERTURA", "BAJA_VENCIMIENTO"].includes(d.tipo) && !d.loteId)
    throw Error("Elegí el lote.");
  if (d.tipo === "BAJA_VENCIMIENTO" && !d.destinoBaja)
    throw Error("Indicá qué se hizo con el producto.");
  return db.transaction(async (tx) => {
    await bloquearStock(tx);
    const filas = await tx
      .select({ s: stockLotes, p: productos, l: lotes })
      .from(stockLotes)
      .innerJoin(productos, eq(productos.id, stockLotes.productoId))
      .innerJoin(lotes, eq(lotes.id, stockLotes.loteId))
      .where(
        and(
          eq(productos.esInsumo, false),
          d.productoId ? eq(stockLotes.productoId, d.productoId) : undefined,
          d.loteId ? eq(stockLotes.loteId, d.loteId) : undefined,
        ),
      );
    if (!filas.length) throw Error("No hay lotes para ese alcance.");
    if (
      d.tipo === "BAJA_VENCIMIENTO" &&
      filas.some(
        (f) => !f.l.fechaVencimiento || f.l.fechaVencimiento >= hoyStock(),
      )
    )
      throw Error("El lote todavía no está vencido.");
    const [c] = await tx
      .insert(conteosStock)
      .values({ ...d, usuarioId })
      .returning();
    const [vencido] = await tx
      .select()
      .from(motivosAjuste)
      .where(eq(motivosAjuste.nombre, "Vencido"));
    await tx
      .insert(conteoLineas)
      .values(
        filas.map(({ s, p }) => ({
          conteoId: c.id,
          productoId: p.id,
          loteId: s.loteId,
          segunSistema: s.unidadesEnDeposito,
          contado:
            d.tipo === "BAJA_VENCIMIENTO"
              ? 0
              : d.tipo === "APERTURA"
                ? s.unidadesEnDeposito
                : null,
          motivoId: d.tipo === "BAJA_VENCIMIENTO" ? vencido?.id : null,
          ppp: p.ppp,
        })),
      );
    if (d.tipo === "APERTURA") {
      await tx.execute(
        sql`update conteo_lineas cl set diferencia=cl.segun_sistema-coalesce((select sum(case when m.estado='anulado' or m.tipo='venta_consignacion' then 0 when m.tipo in ('produccion','devolucion_consignacion') then il.cantidad when m.tipo='ajuste' then case when i.cantidad<0 then -abs(il.cantidad) else abs(il.cantidad) end else -il.cantidad end) from movimiento_item_lotes il join movimiento_items i on i.id=il.item_id join movimientos m on m.id=i.movimiento_id where i.producto_id=cl.producto_id and il.lote_id=cl.lote_id),0),motivo_id=(select id from motivos_ajuste where tratamiento='APERTURA' limit 1) where cl.conteo_id=${c.id}`,
      );
    }
    await audit(tx, usuarioId, c.id, { tipo: d.tipo, accion: "iniciar" });
    return c.id;
  });
}
async function cargarBorrador(
  tx: Tx,
  id: string,
  actor: string,
  admin: boolean,
) {
  const [c] = await tx
    .select()
    .from(conteosStock)
    .where(eq(conteosStock.id, id))
    .for("update");
  if (!c || c.estado !== "BORRADOR")
    throw Error("El conteo ya está confirmado o descartado.");
  if (c.usuarioId !== actor && !admin)
    throw Error("Este conteo pertenece a otro usuario.");
  return c;
}
export async function guardarConteo(
  id: string,
  datos: LineasInput,
  actor: string,
  admin = false,
) {
  const d = lineasInput.parse(datos);
  if (new Set(d.map((l) => l.id)).size !== d.length)
    throw Error("Hay líneas repetidas.");
  return db.transaction(async (tx) => {
    await cargarBorrador(tx, id, actor, admin);
    for (const l of d) {
      const rows = await tx
        .update(conteoLineas)
        .set({ contado: l.contado, motivoId: l.motivoId, nota: l.nota })
        .where(and(eq(conteoLineas.id, l.id), eq(conteoLineas.conteoId, id)))
        .returning();
      if (!rows.length) throw Error("La línea no pertenece al conteo.");
    }
  });
}
export async function descartarConteo(
  id: string,
  actor: string,
  admin = false,
) {
  return db.transaction(async (tx) => {
    await cargarBorrador(tx, id, actor, admin);
    await tx
      .update(conteosStock)
      .set({ estado: "DESCARTADO" })
      .where(eq(conteosStock.id, id));
    await audit(tx, actor, id, { accion: "descartar" });
  });
}
async function movimiento(
  tx: Tx,
  c: typeof conteosStock.$inferSelect,
  l: typeof conteoLineas.$inferSelect,
  tipo: "ajuste" | "devolucion_consignacion",
  cantidad: number,
  actor: string,
  observaciones: string,
  clienteId?: string,
  consignacionId?: string,
) {
  const [m] = await tx
    .insert(movimientos)
    .values({
      fecha: c.fecha,
      tipo,
      conteoId: c.id,
      origen: c.tipo === "APERTURA" ? "apertura_stock" : "conteo_stock",
      creadoPor: actor,
      observaciones,
      clienteId,
    })
    .returning();
  const [it] = await tx
    .insert(movimientoItems)
    .values({
      movimientoId: m.id,
      productoId: l.productoId,
      cantidad,
      costo: String(round2(Math.abs(cantidad) * Number(l.ppp))),
      consignacionId,
    })
    .returning();
  await tx
    .insert(movimientoItemLotes)
    .values({ itemId: it.id, loteId: l.loteId, cantidad });
  return m.id;
}
export async function confirmarConteo(
  id: string,
  actor: string,
  admin = false,
) {
  return db.transaction(async (tx) => {
    await bloquearStock(tx);
    const c = await cargarBorrador(tx, id, actor, admin);
    if (c.tipo === "APERTURA" && !admin)
      throw Error(
        "Solo administración confirma aperturas junto con la apertura contable.",
      );
    const ls = await tx
      .select()
      .from(conteoLineas)
      .where(eq(conteoLineas.conteoId, id));
    const motivos = await tx.select().from(motivosAjuste);
    const lineasAsiento: {
      codigo: string;
      debe: number;
      haber: number;
      concepto: string;
    }[] = [];
    let contados = 0,
      conDiferencia = 0,
      faltante = 0,
      sobrante = 0,
      impacto = 0;
    for (const l of ls) {
      if (l.contado === null) continue;
      contados++;
      const [s] = await tx
        .select()
        .from(stockLotes)
        .where(
          and(
            eq(stockLotes.productoId, l.productoId),
            eq(stockLotes.loteId, l.loteId),
          ),
        )
        .for("update");
      const [p] = await tx
        .select()
        .from(productos)
        .where(eq(productos.id, l.productoId))
        .for("update");
      if (
        !s ||
        s.unidadesEnDeposito !== l.segunSistema ||
        Number(p.ppp) !== Number(l.ppp)
      )
        throw Error(
          "Cambió el stock o el PPP desde que se inició el conteo. Descartalo y empezá uno nuevo.",
        );
      let diferencia = l.contado - l.segunSistema;
      const motivo = motivos.find((m) => m.id === l.motivoId && m.activo);
      let retornos = 0;
      if (c.tipo === "BAJA_VENCIMIENTO") {
        const [lt] = await tx
          .select()
          .from(lotes)
          .where(eq(lotes.id, l.loteId));
        if (!lt.fechaVencimiento || lt.fechaVencimiento >= hoyStock())
          throw Error("El lote no está vencido.");
        if (diferencia > 0)
          throw Error("Una baja no puede aumentar el depósito.");
        if (c.retirarConsignacion) {
          const cs = await tx
            .select()
            .from(consignaciones)
            .where(
              and(
                eq(consignaciones.productoId, l.productoId),
                eq(consignaciones.loteId, l.loteId),
              ),
            )
            .for("update");
          for (const csig of cs) {
            const n = csig.entregadas - csig.vendidas - csig.devueltas;
            if (n <= 0) continue;
            await tx
              .update(consignaciones)
              .set({ devueltas: csig.devueltas + n })
              .where(eq(consignaciones.id, csig.id));
            await movimiento(
              tx,
              c,
              l,
              "devolucion_consignacion",
              n,
              actor,
              "Retiro por vencimiento",
              csig.clienteId,
              csig.id,
            );
            retornos += n;
          }
          const v = round2(retornos * Number(l.ppp));
          if (v)
            lineasAsiento.push(
              {
                codigo: "1.1.3",
                debe: v,
                haber: 0,
                concepto: "Retiro de consignación",
              },
              {
                codigo: "1.1.5",
                debe: 0,
                haber: v,
                concepto: "Retiro de consignación",
              },
            );
          diferencia -= retornos;
        }
      }
      if (c.tipo === "APERTURA") {
        const [delta] = await tx.execute<{ n: number }>(
          sql`select coalesce(sum(case when m.estado='anulado' or m.tipo='venta_consignacion' then 0 when m.tipo in ('produccion','devolucion_consignacion') then il.cantidad when m.tipo='ajuste' then case when i.cantidad<0 then -abs(il.cantidad) else abs(il.cantidad) end else -il.cantidad end),0)::int n from movimiento_item_lotes il join movimiento_items i on i.id=il.item_id join movimientos m on m.id=i.movimiento_id where i.producto_id=${l.productoId} and il.lote_id=${l.loteId}`,
        );
        diferencia = l.segunSistema - Number(delta.n);
        if (diferencia !== l.diferencia)
          throw Error(
            "Cambió el historial desde que preparaste la apertura. Volvé a iniciarla para revisar el importe.",
          );
        if (diferencia < 0)
          throw Error(
            "La apertura no puede compensar un exceso de movimientos. Revisá el historial.",
          );
        if (!l.nota?.trim())
          throw Error(
            "Indicá la fecha de corte y el respaldo del saldo inicial en la nota.",
          );
      }
      if (diferencia !== 0) {
        if (
          c.tipo !== "APERTURA" &&
          (!motivo || motivo.tratamiento === "APERTURA")
        )
          throw Error(
            "Cada diferencia requiere un motivo válido. La apertura se registra desde Verificar consistencia.",
          );
        if (c.tipo === "BAJA_VENCIMIENTO" && motivo?.nombre !== "Vencido")
          throw Error("La baja usa el motivo Vencido.");
        if (motivo?.tratamiento === "BAJA" && diferencia > 0)
          throw Error("Una baja no puede registrar sobrantes.");
        const mid = await movimiento(
          tx,
          c,
          l,
          "ajuste",
          diferencia,
          actor,
          `${c.tipo} · ${motivo?.nombre ?? "Apertura de stock"} · ${l.nota ?? ""} ${c.destinoBaja ?? ""}`,
        );
        if (c.tipo !== "APERTURA")
          await tx
            .update(stockLotes)
            .set({ unidadesEnDeposito: l.contado })
            .where(
              and(
                eq(stockLotes.productoId, l.productoId),
                eq(stockLotes.loteId, l.loteId),
              ),
            );
        const v = round2(Math.abs(diferencia) * Number(l.ppp));
        const concepto = `${p.nombre} · lote ${l.loteId.slice(0, 8)}`;
        if (v)
          lineasAsiento.push(
            {
              codigo: diferencia > 0 ? "1.1.3" : "5.1.8",
              debe: v,
              haber: 0,
              concepto,
            },
            {
              codigo:
                diferencia > 0
                  ? c.tipo === "APERTURA"
                    ? "3.1.1"
                    : "4.2.2"
                  : "1.1.3",
              debe: 0,
              haber: v,
              concepto,
            },
          );
        conDiferencia++;
        faltante += Math.max(0, -diferencia);
        sobrante += Math.max(0, diferencia);
        impacto += Math.sign(diferencia) * v;
        await tx
          .update(conteoLineas)
          .set({ diferencia, movimientoId: mid })
          .where(eq(conteoLineas.id, l.id));
      } else
        await tx
          .update(conteoLineas)
          .set({ diferencia: 0 })
          .where(eq(conteoLineas.id, l.id));
    }
    if (!contados) throw Error("Ingresá al menos un lote contado.");
    const asientoId = await insertarAsiento(tx, {
      fecha: c.fecha,
      descripcion: `Stock · ${c.tipo} · ${id.slice(0, 8)}`,
      origen: "conteo_stock",
      creadorId: actor,
      lineas: lineasAsiento,
    });
    await tx
      .update(conteosStock)
      .set({
        estado: "CONFIRMADO",
        lotesContados: contados,
        lotesConDiferencia: conDiferencia,
        faltanteU: faltante,
        sobranteU: sobrante,
        impacto: String(round2(impacto)),
        asientoId,
        confirmadoEn: new Date(),
      })
      .where(eq(conteosStock.id, id));
    await audit(tx, actor, id, {
      accion: "confirmar",
      contados,
      conDiferencia,
      faltante,
      sobrante,
      impacto,
      asientoId,
    });
    return { id, asientoId };
  });
}
