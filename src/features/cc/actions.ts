"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/db";
import { ccMovimientos } from "@/db/schema";

import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";
import { round2 } from "@/lib/stock";
import {
  ajusteCcInput,
  cobroInput,
  pagoInput,
  type AjusteCcInput,
  type CobroInput,
  type PagoInput,
} from "./schema";

export type ActionResult =
  { ok: true; id: string } | { ok: false; error: string };

async function registrarCompatible(
  tipo: "recibo" | "orden_pago",
  terceroId: string,
  fecha: string,
  monto: number,
  medio: string,
  concepto: string | null | undefined,
): Promise<ActionResult> {
  const { cuentasTesoreria } = await import("@/db/schema"),
    { pendientes } = await import("@/features/tesoreria/lib/ledger"),
    { confirmarDocumento } = await import("@/features/tesoreria/actions");
  const cuentas = await db.select().from(cuentasTesoreria),
    cuenta = cuentas.find(
      (c) =>
        c.tipo ===
        (medio === "efectivo"
          ? "CAJA"
          : medio === "mercado_pago"
            ? "MP"
            : "BANCO"),
    );
  if (!cuenta)
    return { ok: false, error: "No se encontró la cuenta de tesorería." };
  const p = await pendientes(),
    lista = (tipo === "recibo" ? p.ventas : p.compras)
      .filter((f) => f.terceroId === terceroId)
      .sort((a, b) => a.vence.localeCompare(b.vence));
  let resto = monto;
  const imputaciones = lista
    .map((f) => {
      const importe = Math.min(resto, f.pendiente);
      resto -= importe;
      return {
        id: f.id,
        clase: f.clase as "factura" | "movimiento" | "proveedor",
        importe,
      };
    })
    .filter((i) => i.importe > 0);
  return confirmarDocumento({
    tipo,
    terceroId,
    fecha,
    descripcion: concepto ?? "",
    imputaciones,
    medios: [{ cuentaId: cuenta.id, importe: monto }],
    diferenciaTipo: "abierta",
    comisionIva: false,
    creditoUsado: 0,
    confirmarSaldo: false,
  });
}
export async function registrarCobro(input: CobroInput): Promise<ActionResult> {
  await requireRole(["admin", "ventas"]);
  const p = cobroInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  return registrarCompatible(
    "recibo",
    p.data.clienteId,
    p.data.fecha,
    p.data.monto,
    p.data.medioPago,
    p.data.concepto,
  );
}
export async function registrarPago(input: PagoInput): Promise<ActionResult> {
  await requireRole(["admin", "ventas"]);
  const p = pagoInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  return registrarCompatible(
    "orden_pago",
    p.data.proveedorId,
    p.data.fecha,
    p.data.monto,
    p.data.medioPago,
    p.data.concepto,
  );
}

/** Ajuste manual del saldo (ver convención de signo en el schema). Solo admin. */
export async function registrarAjusteCc(
  input: AjusteCcInput,
): Promise<ActionResult> {
  const user = await requireRole(["admin"]);

  const parsed = ajusteCcInput.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Datos inválidos.",
    };
  }
  const data = parsed.data;

  const aumenta = data.monto > 0;
  const monto = String(round2(Math.abs(data.monto)));
  const esDebe =
    (data.entidadTipo === "cliente" && aumenta) ||
    (data.entidadTipo === "proveedor" && !aumenta);

  const [row] = await db
    .insert(ccMovimientos)
    .values({
      entidadTipo: data.entidadTipo,
      entidadId: data.entidadId,
      fecha: data.fecha,
      concepto: data.concepto,
      debe: esDebe ? monto : "0",
      haber: esDebe ? "0" : monto,
      origen: "ajuste",
      creadoPor: user.id,
    })
    .returning({ id: ccMovimientos.id });

  await registrarAuditoria({
    actorId: user.id,
    accion: "crear",
    entidad: "cc_movimiento",
    entidadId: row.id,
    datos: {
      entidadTipo: data.entidadTipo,
      entidadId: data.entidadId,
      monto: data.monto,
    },
  });

  const base = data.entidadTipo === "cliente" ? "/clientes" : "/proveedores";
  revalidatePath(`${base}/${data.entidadId}`);
  revalidatePath(base);
  return { ok: true, id: row.id };
}
