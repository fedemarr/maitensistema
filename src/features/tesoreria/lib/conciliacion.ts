import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/features/finanzas/lib/posting";
import {
  extractoLineas,
  movimientosTesoreria,
  reglasConciliacion,
  planCuentas,
  documentosTesoreria,
} from "@/db/schema";
import {
  asiento,
  bloquear,
  saldoCuenta,
  siguiente,
  actualizarCobros,
} from "./ledger";
import { dinero } from "../schema";
import type { LineaImportada } from "./extracto";
export async function cruzar(tx: Tx, sistemaId: string, extractoId: string) {
  const m = await tx.query.movimientosTesoreria.findFirst({
      where: eq(movimientosTesoreria.id, sistemaId),
    }),
    e = await tx.query.extractoLineas.findFirst({
      where: eq(extractoLineas.id, extractoId),
    });
  if (
    !m ||
    !e ||
    m.cuentaId !== e.cuentaId ||
    m.excluido ||
    m.extractoLineaId ||
    e.movimientoId
  )
    throw new Error("Las filas no se pueden cruzar.");
  if (Math.abs(Number(m.importe) - Number(e.importe)) > 0.005)
    throw new Error("Los importes requieren registrar la diferencia.");
  await tx
    .update(movimientosTesoreria)
    .set({ extractoLineaId: e.id })
    .where(eq(movimientosTesoreria.id, m.id));
  await tx
    .update(extractoLineas)
    .set({ movimientoId: m.id })
    .where(eq(extractoLineas.id, e.id));
}
export async function registrarCargos(
  tx: Tx,
  lineas: {
    linea: typeof extractoLineas.$inferSelect;
    cuentaContableId: string;
    reglaId?: string;
  }[],
  actor: string,
) {
  const c = await saldoCuenta(tx, lineas[0].linea.cuentaId),
    total = dinero(lineas.reduce((a, l) => a + Number(l.linea.importe), 0));
  if (
    lineas.some(
      (l) =>
        l.linea.movimientoId ||
        l.linea.cuentaId !== c.id ||
        Math.sign(Number(l.linea.importe)) !== Math.sign(total),
    )
  )
    throw new Error("Líneas inválidas.");
  const descripcion = lineas
      .map((l) => l.linea.descripcion)
      .join(" + ")
      .slice(0, 500),
    lineasAsiento = lineas.map((l) => ({
      cuentaId: l.cuentaContableId,
      debe: total < 0 ? Math.abs(Number(l.linea.importe)) : 0,
      haber: total > 0 ? Number(l.linea.importe) : 0,
    }));
  lineasAsiento.push({
    cuentaId: c.cuentaContableId,
    debe: Math.max(0, total),
    haber: Math.max(0, -total),
  });
  const asientoId = await asiento(
      tx,
      lineas[0].linea.fecha,
      descripcion,
      actor,
      lineasAsiento,
    ),
    tipo = total < 0 ? "otro_egreso" : "otro_ingreso",
    numero = await siguiente(tx, tipo),
    [doc] = await tx
      .insert(documentosTesoreria)
      .values({
        tipo,
        numero,
        fecha: lineas[0].linea.fecha,
        descripcion,
        total: String(Math.abs(total)),
        asientoId,
        creadoPor: actor,
      })
      .returning();
  for (const l of lineas) {
    const [m] = await tx
      .insert(movimientosTesoreria)
      .values({
        cuentaId: c.id,
        documentoId: doc.id,
        fecha: l.linea.fecha,
        importe: l.linea.importe,
        descripcion: l.linea.descripcion,
        reglaId: l.reglaId,
      })
      .returning();
    await cruzar(tx, m.id, l.linea.id);
    if (l.reglaId)
      await tx
        .update(reglasConciliacion)
        .set({ usos: sql`${reglasConciliacion.usos}+1`, ultimaVez: new Date() })
        .where(eq(reglasConciliacion.id, l.reglaId));
  }
  return doc.id;
}
export async function importarLineas(
  tx: Tx,
  cuentaId: string,
  lineas: LineaImportada[],
  actor: string,
) {
  await bloquear(tx);
  const c = await saldoCuenta(tx, z.uuid().parse(cuentaId));
  if (!["BANCO", "TARJETA"].includes(c.tipo))
    throw new Error("La importación está habilitada para Banco y Tarjeta.");
  const reglas = await tx
      .select()
      .from(reglasConciliacion)
      .where(
        and(
          eq(reglasConciliacion.activa, true),
          sql`(${reglasConciliacion.cuentaId} is null or ${reglasConciliacion.cuentaId}=${cuentaId})`,
        ),
      ),
    plan = await tx.select().from(planCuentas),
    nuevas: (typeof extractoLineas.$inferSelect | undefined)[] = [];
  for (const l of lineas) {
    const [e] = await tx
      .insert(extractoLineas)
      .values({
        ...l,
        cuentaId,
        importe: String(l.importe),
        saldo: l.saldo === null ? null : String(l.saldo),
      })
      .onConflictDoNothing()
      .returning();
    nuevas.push(e);
  }
  reglas.sort(
    (a, b) => Number(Boolean(b.cuentaId)) - Number(Boolean(a.cuentaId)),
  );
  const reglaPara = (e: typeof extractoLineas.$inferSelect) =>
      reglas.find((r) => r.codigo && r.codigo === e.codigo),
    usados = new Set<string>();
  for (let i = 0; i < nuevas.length; i++) {
    const e = nuevas[i];
    if (!e || usados.has(e.id)) continue;
    const r = reglaPara(e);
    if (!r?.automatica || Math.abs(Number(e.importe)) > Number(r.tope))
      continue;
    const codigo = plan.find((p) => p.id === r.cuentaContableId)?.codigo;
    // El IVA vecino de una comisión se registra junto con ella, nunca por separado.
    if (
      codigo === "1.1.7" &&
      [nuevas[i - 1], nuevas[i + 1]].some(
        (n) =>
          n &&
          plan.find((p) => p.id === reglaPara(n)?.cuentaContableId)?.codigo ===
            "5.2.1",
      )
    )
      continue;
    const pareja =
      codigo === "5.2.1"
        ? [nuevas[i - 1], nuevas[i + 1]].find(
            (n) =>
              n &&
              !usados.has(n.id) &&
              n.fecha === e.fecha &&
              plan.find((p) => p.id === reglaPara(n)?.cuentaContableId)
                ?.codigo === "1.1.7" &&
              [0.21, 0.105].some(
                (t) =>
                  Math.abs(dinero(Number(e.importe) * t) - Number(n.importe)) <
                  0.005,
              ),
          )
        : undefined;
    const items = [
      { linea: e, cuentaContableId: r.cuentaContableId, reglaId: r.id },
    ];
    if (pareja) {
      const pr = reglaPara(pareja)!;
      if (Math.abs(Number(pareja.importe)) > Number(pr.tope)) continue;
      items.push({
        linea: pareja,
        cuentaContableId: pr.cuentaContableId,
        reglaId: pr.id,
      });
    }
    await registrarCargos(tx, items, actor);
    items.forEach((it) => usados.add(it.linea.id));
  }
  await actualizarCobros(tx);
  return nuevas.filter(Boolean).length;
}
