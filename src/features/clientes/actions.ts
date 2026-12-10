"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { db } from "@/db";
import { clienteAuditoria, clientes } from "@/db/schema";
import { consultarPadron } from "@/features/afip/lib/padron";
import { registrarAuditoria } from "@/lib/audit";
import { requireRole } from "@/lib/auth";

import { clienteConDoc, getCliente } from "./queries";
import { clienteInput, cuitValido, soloDigitos, type ClienteInput, type DatosPadron } from "./schema";

export type ActionResult =
  | { ok: true; id: string }
  | { ok: false; error: string; duplicado?: { id: string; nombre: string } };

/** Campos que se comparan para el historial (§5.3). */
const CAMPOS = [
  "razonSocial",
  "nombreFantasia",
  "tipo",
  "activo",
  "docTipo",
  "docNumero",
  "condicionIva",
  "domCalle",
  "domLocalidad",
  "domProvincia",
  "domCp",
  "contactoNombre",
  "contactoRol",
  "telefono",
  "mailContacto",
  "mailFacturacion",
  "direccionEntrega",
  "condicionPago",
  "plazoDias",
  "canal",
  "sociaResponsable",
  "notas",
] as const;

const aTexto = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));

export async function guardarCliente(input: ClienteInput, id?: string): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);

  const parsed = clienteInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join(" ") };
  }
  const { padronConsultado, ...data } = parsed.data;

  const anterior = id ? await getCliente(id) : undefined;
  if (id && !anterior) return { ok: false, error: "El cliente no existe." };

  if (data.docNumero) {
    const dup = await clienteConDoc(data.docTipo, data.docNumero, id);
    if (dup) {
      return {
        ok: false,
        error: `Ya existe un cliente con ese ${data.docTipo === "cuit" ? "CUIT" : "DNI"}: ${dup.nombre}. Abrilo en vez de crear uno nuevo.`,
        duplicado: dup,
      };
    }
  }

  const ahora = new Date();
  const valores = {
    ...data,
    modificadoPor: user.id,
    ...(padronConsultado ? { padronConsultadoEl: ahora } : {}),
  };

  const clienteId = await db.transaction(async (tx) => {
    if (id && anterior) {
      await tx.update(clientes).set(valores).where(eq(clientes.id, id));
      const cambios = CAMPOS.filter((k) => aTexto(anterior[k]) !== aTexto(data[k])).map((k) => ({
        clienteId: id,
        usuarioId: user.id,
        campo: k,
        valorAnterior: aTexto(anterior[k]),
        valorNuevo: aTexto(data[k]),
        createdAt: ahora,
      }));
      if (cambios.length) await tx.insert(clienteAuditoria).values(cambios);
      return id;
    }
    const [row] = await tx
      .insert(clientes)
      .values({ ...valores, creadoPor: user.id })
      .returning({ id: clientes.id });
    await tx.insert(clienteAuditoria).values({
      clienteId: row.id,
      usuarioId: user.id,
      campo: "alta",
      valorNuevo: data.razonSocial,
      createdAt: ahora,
    });
    return row.id;
  });

  await registrarAuditoria({
    actorId: user.id,
    accion: id ? "editar" : "crear",
    entidad: "cliente",
    entidadId: clienteId,
    datos: { razonSocial: data.razonSocial, docTipo: data.docTipo },
  });

  revalidatePath("/clientes");
  revalidatePath(`/clientes/${clienteId}`);
  return { ok: true, id: clienteId };
}

/** Desactivar / reactivar (D-31: nunca se borra). El aviso de saldo lo da la pantalla. */
export async function toggleClienteActivo(id: string, activo: boolean): Promise<ActionResult> {
  const user = await requireRole(["admin", "ventas"]);
  const anterior = await getCliente(id);
  if (!anterior) return { ok: false, error: "El cliente no existe." };
  if (anterior.activo === activo) return { ok: true, id };

  await db.transaction(async (tx) => {
    await tx.update(clientes).set({ activo, modificadoPor: user.id }).where(eq(clientes.id, id));
    await tx.insert(clienteAuditoria).values({
      clienteId: id,
      usuarioId: user.id,
      campo: "activo",
      valorAnterior: String(anterior.activo),
      valorNuevo: String(activo),
    });
  });
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "cliente",
    entidadId: id,
    datos: { activo },
  });
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  return { ok: true, id };
}

/** "Traer del padrón de ARCA" (§2.6). Solo lee: el formulario decide qué guardar. */
export async function traerDelPadron(
  cuit: string,
): Promise<{ ok: true; datos: DatosPadron } | { ok: false; error: string }> {
  const user = await requireRole(["admin", "ventas"]);
  const d = soloDigitos(cuit);
  if (!cuitValido(d)) return { ok: false, error: "El CUIT no es válido." };

  const res = await consultarPadron(d);
  await registrarAuditoria({
    actorId: user.id,
    accion: "editar",
    entidad: "padron_arca",
    datos: { cuit: d, ok: res.ok, ...(res.ok ? {} : { error: res.error.slice(0, 300) }) },
  });
  if (!res.ok) {
    console.error("Padrón ARCA:", res.error);
    return {
      ok: false,
      error: "ARCA no devolvió datos para ese CUIT (o el servicio no respondió). Cargalo a mano; podés reintentar después.",
    };
  }
  return res;
}
