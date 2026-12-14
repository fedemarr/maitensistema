import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/db";
import { bloquearStock } from "@/features/stock/fefo";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * `db.transaction` que hace ROLLBACK cuando el callback devuelve `{ ok: false }`.
 * Antes, un error a mitad de camino (p. ej. stock insuficiente en el 2.º ítem)
 * devolvía ok:false pero la transacción confirmaba lo que ya había escrito
 * (cabecera del movimiento, stock del 1.er ítem).
 */
export class Rollback extends Error {
  constructor(readonly resultado: { ok: false; error: string }) {
    super(resultado.error);
  }
}
export async function transaccion<
  T extends { ok: true } | { ok: false; error: string },
>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
    await bloquearStock(tx);
      await tx.execute(sql`select pg_advisory_xact_lock(72411910)`);
      const r = await fn(tx);
      if (!r.ok) throw new Rollback(r as { ok: false; error: string });
      return r;
    });
  } catch (e) {
    if (e instanceof Rollback) return e.resultado as T;
    throw e;
  }
}

