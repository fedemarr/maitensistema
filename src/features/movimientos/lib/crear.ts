import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import {
  clientes,
  consignaciones,
  movimientoItemLotes,
  movimientoItems,
  movimientos,
  productos,
  stockLotes,
} from "@/db/schema";
import { pdfEnBucket } from "@/features/afip/lib/pdf-subido";
import {
  clienteDeMovimiento,
  guardarExterna,
  validarExterna,
} from "@/features/afip/lib/estado";
import { completarPrecio, renglonNeto } from "@/features/afip/importes";
import {
  estadoInicial,
  llevaFacturacion,
  numeroComprobante,
} from "@/features/afip/schema";
import { generarAsientoMovimiento } from "@/features/finanzas/lib/posting";
import { registrarAuditoria } from "@/lib/audit";
import { round2 } from "@/lib/stock";
import { tomarFefo } from "@/features/stock/fefo";
import {
  configuracionConsignacion,
  configuracionStock,
  lotes,
} from "@/db/schema";
import { crearRemito } from "@/features/consignaciones/lib/remito";
import { imputarCreditoACuenta } from "@/features/tesoreria/lib/a-cuenta";
import { hoyStock } from "@/features/stock/schema";
import { movimientoInput, reglaDe, type MovimientoInput } from "../schema";

import { transaccion, type Tx } from "./tx";

export type ActionResult =
  { ok: true; id: string } | { ok: false; error: string };

export const revalidar = () => {
  revalidatePath("/movimientos");
  revalidatePath("/stock");
  revalidatePath("/consignaciones");
  revalidatePath("/clientes");
  revalidatePath("/reportes");
  revalidatePath("/finanzas");
  revalidatePath("/");
};

export function sumarDias(fechaISO: string, dias: number) {
  const d = new Date(`${fechaISO}T00:00:00`);
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

/**
 * Núcleo de creación de movimiento SIN control de permisos. Lo usa la acción
 * `crearMovimiento` (con el usuario) y el webhook de Tiendanube (con actor
 * nulo y `meta.origen = "tiendanube"`).
 */
export type MetaCreacion = {
  envioCostoTienda?: number | null;
  tiendanubeTotal?: number;
  origen?: string;
  origenExterno?: string | null;
  /** Adenda v1.12: venta / devolución generada por una rendición. */
  rendicionId?: string | null;
};

type ResultadoTx =
  | {
      ok: true;
      id: string;
      clienteId: string | null;
      remitoId: string | null;
      datos: Record<string, unknown>;
    }
  | { ok: false; error: string };

export async function crearMovimientoComo(
  input: MovimientoInput,
  actorId: string | null,
  meta: MetaCreacion = {},
): Promise<ActionResult & { remitoId?: string | null }> {
  const r = await transaccion((tx) =>
    crearMovimientoEnTx(tx, input, actorId, meta),
  );
  if (!r.ok) return r;
  await registrarAuditoria({
    actorId,
    accion: "crear",
    entidad: "movimiento",
    entidadId: r.id,
    datos: r.datos,
  });
  revalidar();
  if (r.clienteId) revalidatePath(`/clientes/${r.clienteId}`);
  return { ok: true, id: r.id, remitoId: r.remitoId };
}

/**
 * Lo mismo, dentro de una transacción abierta por el llamador (la rendición de
 * consignación crea venta + devolución + recibo en un solo gesto). Si devuelve
 * ok:false, el llamador tiene que deshacer (`transaccion` lo hace solo).
 * No registra auditoría: la devuelve en `datos` para que el llamador la anote
 * después de confirmar.
 */
export async function crearMovimientoEnTx(
  tx: Tx,
  input: MovimientoInput,
  actorId: string | null,
  meta: MetaCreacion = {},
): Promise<ResultadoTx> {
  const parsed = movimientoInput.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Datos inválidos.",
    };
  }
  const data = parsed.data;
  if (
    Number(data.envioCobradoBruto) > 0 &&
    !["venta", "venta_consignacion"].includes(data.tipo)
  )
    return { ok: false, error: "El envío cobrado solo corresponde a ventas." };
  if (String(data.tipo) === "ajuste")
    return { ok: false, error: "Los ajustes se hacen contando desde Stock." };
  const regla = reglaDe(data.tipo);

  if (
    regla.tercero === "cliente_req" &&
    !data.clienteId &&
    !data.nuevoCliente
  ) {
    return {
      ok: false,
      error: llevaFacturacion(data.tipo)
        ? 'Una venta necesita cliente. Si no está identificado, elegí "Consumidor final".'
        : "Este tipo de movimiento requiere un cliente.",
    };
  }
  const comprobante = llevaFacturacion(data.tipo)
    ? (data.comprobante ?? "sistema")
    : null;
  if (comprobante === "externa" && !data.externa) {
    return {
      ok: false,
      error:
        "Cargá los datos de la factura de ARCA (tipo, punto de venta, número y fecha).",
    };
  }
  if (
    comprobante === "externa" &&
    data.externa?.pdfPath &&
    !(await pdfEnBucket(data.externa.pdfPath))
  ) {
    return {
      ok: false,
      error: "No se encontró el PDF subido. Probá adjuntarlo de nuevo.",
    };
  }
  if (regla.pideMedioPago && !data.medioPago) {
    return { ok: false, error: "La venta requiere un medio de pago." };
  }
  if (regla.tercero === "ninguno" && (data.clienteId || data.nuevoCliente)) {
    return { ok: false, error: "Este tipo de movimiento no lleva cliente." };
  }
  if (data.tipo === "ajuste") {
    const haySuma = data.items.some((i) => i.cantidad > 0);
    if (haySuma && !data.loteId) {
      return {
        ok: false,
        error: "Un ajuste que suma stock necesita indicar el lote.",
      };
    }
  }
  for (const it of data.items) {
    if (data.tipo === "ajuste") {
      if (it.cantidad === 0)
        return { ok: false, error: "La cantidad del ajuste no puede ser 0." };
    } else if (it.cantidad <= 0) {
      return { ok: false, error: "Las cantidades deben ser mayores a 0." };
    }
  }

  const result = await (async () => {
    // Cliente (alta rápida).
    let clienteId = data.clienteId;
    if (!clienteId && data.nuevoCliente) {
      const [c] = await tx
        .insert(clientes)
        .values({
          razonSocial: data.nuevoCliente.nombre,
          tipo: data.nuevoCliente.tipo,
          notas: "Alta rápida desde Movimientos: completar los datos fiscales.",
          creadoPor: actorId,
          modificadoPor: actorId,
        })
        .returning({ id: clientes.id });
      clienteId = c.id;
    }

    const [mov] = await tx
      .insert(movimientos)
      .values({
        fecha: data.fecha,
        envioCostoTienda:
          meta.envioCostoTienda == null ? null : String(meta.envioCostoTienda),
        tiendanubeTotal:
          meta.tiendanubeTotal === undefined
            ? null
            : String(meta.tiendanubeTotal),
        envioCobradoBruto: String(data.envioCobradoBruto ?? 0),
        envioCobradoNeto: String(round2((data.envioCobradoBruto ?? 0) / 1.21)),
        envioDescripcion: data.envioDescripcion,
        envioOrigen: meta.origen === "tiendanube" ? "TIENDANUBE" : "MANUAL",
        tipo: data.tipo,
        clienteId: clienteId ?? null,
        prospectoId:
          data.tipo === "tester" || data.tipo === "presentacion"
            ? data.prospectoId
            : null,
        medioPago: regla.pideMedioPago ? (data.medioPago ?? null) : null,
        origen: meta.origen ?? "manual",
        origenExterno: meta.origenExterno ?? null,
        observaciones: data.observaciones,
        // Adenda v1.5: toda venta nace con estado (Tienda Nube incluida: pendiente).
        estadoFacturacion: comprobante ? estadoInicial(comprobante) : null,
        estadoCobro: data.medioPago === "efectivo" ? "cobrada" : "pendiente",
        facturacionPor: comprobante ? actorId : null,
        facturacionEn: comprobante ? new Date() : null,
        rendicionId: meta.rendicionId ?? null,
        creadoPor: actorId,
      })
      .returning({ id: movimientos.id });

    // Adenda v1.12: toda entrega tiene plazo para rendir (D-89).
    const [cfgConsig] =
      regla.consig === "entregar"
        ? await tx.select().from(configuracionConsignacion).limit(1)
        : [];
    const rendirAntesDe =
      data.rendirAntesDe ?? sumarDias(data.fecha, cfgConsig?.plazoDias ?? 30);
    if (regla.consig === "entregar" && rendirAntesDe < data.fecha)
      return {
        ok: false as const,
        error: "El plazo para rendir no puede ser anterior a la entrega.",
      };
    const lineasRemito: {
      consignacionId: string;
      productoId: string;
      producto: string;
      sku: string;
      loteId: string;
      cantidad: number;
    }[] = [];

    let totalCredito = 0;

    for (const it of data.items) {
      const prod = await tx.query.productos.findFirst({
        where: eq(productos.id, it.productoId),
        columns: { ppp: true, nombre: true, esInsumo: true },
      });
      if (!prod || prod.esInsumo) {
        return { ok: false as const, error: "Ítem con producto inválido." };
      }
      const ppp = Number(prod.ppp);
      const abs = Math.abs(it.cantidad);
      const tomasLote: { loteId: string; cantidad: number }[] = [];
      let consignacionRef: string | null = null;

      // ── Efecto sobre el depósito (stock_lotes) ──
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
              eq(stockLotes.loteId, data.loteId!),
            ),
          )
          .limit(1);
        if (existe.length) {
          await tx
            .update(stockLotes)
            .set({
              unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} + ${abs}`,
            })
            .where(
              and(
                eq(stockLotes.productoId, it.productoId),
                eq(stockLotes.loteId, data.loteId!),
              ),
            );
        } else {
          await tx.insert(stockLotes).values({
            productoId: it.productoId,
            loteId: data.loteId!,
            unidadesEnDeposito: abs,
          });
        }
        tomasLote.push({ loteId: data.loteId!, cantidad: abs });
      }

      // ── Consignaciones ──
      if (regla.consig === "entregar" && clienteId) {
        // Una línea por lote entregado (FEFO), con plazo para rendir (D-89).
        const sku =
          (
            await tx.query.productos.findFirst({
              where: eq(productos.id, it.productoId),
              columns: { sku: true },
            })
          )?.sku ?? "";
        for (const t of tomasLote) {
          const [linea] = await tx
            .insert(consignaciones)
            .values({
              fecha: data.fecha,
              rendirAntesDe,
              clienteId,
              productoId: it.productoId,
              loteId: t.loteId,
              entregadas: t.cantidad,
              movimientoOrigenId: mov.id,
            })
            .returning({ id: consignaciones.id });
          lineasRemito.push({
            consignacionId: linea.id,
            productoId: it.productoId,
            producto: prod.nombre,
            sku,
            loteId: t.loteId,
            cantidad: t.cantidad,
          });
        }
      } else if (
        (regla.consig === "vender" || regla.consig === "devolver") &&
        clienteId
      ) {
        const abiertas = await tx
          .select()
          .from(consignaciones)
          .where(
            and(
              eq(consignaciones.clienteId, clienteId),
              eq(consignaciones.productoId, it.productoId),
              it.consignacionId
                ? eq(consignaciones.id, it.consignacionId)
                : undefined,
            ),
          )
          .orderBy(asc(consignaciones.fecha));
        if (it.consignacionId && !abiertas.length)
          return {
            ok: false as const,
            error: `La línea de consignación de "${prod.nombre}" no es de este cliente.`,
          };
        const [cfgStock] = await tx.select().from(configuracionStock);
        const fechasLotes = await tx.select().from(lotes);
        abiertas.sort((a, b) =>
          (
            fechasLotes.find((l) => l.id === a.loteId)?.fechaVencimiento ??
            "9999"
          ).localeCompare(
            fechasLotes.find((l) => l.id === b.loteId)?.fechaVencimiento ??
              "9999",
          ),
        );
        let restante = abs;
        for (const c of abiertas) {
          if (restante <= 0) break;
          const pend = c.entregadas - c.vendidas - c.devueltas;
          if (pend <= 0) continue;
          const venc = fechasLotes.find(
            (l) => l.id === c.loteId,
          )?.fechaVencimiento;
          if (
            regla.consig === "vender" &&
            cfgStock?.vencidoBloquea &&
            venc &&
            venc < hoyStock()
          )
            continue;
          const toma = Math.min(pend, restante);
          if (!consignacionRef) consignacionRef = c.id;
          if (regla.consig === "vender") {
            await tx
              .update(consignaciones)
              .set({ vendidas: sql`${consignaciones.vendidas} + ${toma}` })
              .where(eq(consignaciones.id, c.id));
          } else {
            await tx
              .update(consignaciones)
              .set({ devueltas: sql`${consignaciones.devueltas} + ${toma}` })
              .where(eq(consignaciones.id, c.id));
            // Devolución apta: vuelve al depósito, al lote de la consignación.
            // No apta (roto / vencido, D-88): se da de baja, no entra al depósito.
            if (it.apto === false) {
              tomasLote.push({ loteId: c.loteId, cantidad: toma });
              restante -= toma;
              continue;
            }
            const existe = await tx
              .select({ u: stockLotes.unidadesEnDeposito })
              .from(stockLotes)
              .where(
                and(
                  eq(stockLotes.productoId, it.productoId),
                  eq(stockLotes.loteId, c.loteId),
                ),
              )
              .limit(1);
            if (existe.length) {
              await tx
                .update(stockLotes)
                .set({
                  unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito} + ${toma}`,
                })
                .where(
                  and(
                    eq(stockLotes.productoId, it.productoId),
                    eq(stockLotes.loteId, c.loteId),
                  ),
                );
            } else {
              await tx.insert(stockLotes).values({
                productoId: it.productoId,
                loteId: c.loteId,
                unidadesEnDeposito: toma,
              });
            }
          }
          tomasLote.push({ loteId: c.loteId, cantidad: toma });
          restante -= toma;
        }
        if (restante > 0) {
          return {
            ok: false as const,
            error: `El cliente no tiene ${abs} u. pendientes de "${prod.nombre}" en consignación.`,
          };
        }
      }

      // ── Ingreso y costo del ítem (todo sin IVA, spec v1.2 §1.5) ──
      // Adenda v1.7: el precio tipeado (bruto o neto) manda; se guardan los dos.
      const p = completarPrecio({
        precioNeto: it.precioNeto,
        precioBruto: it.precioBruto,
        ancla: it.precioAncla,
      });
      const ing =
        regla.impacto === "ingreso" ? renglonNeto({ cantidad: abs, ...p }) : 0;
      if (regla.pidePrecio && data.medioPago !== "efectivo") {
        totalCredito += ing;
      }
      let costo = 0;
      if (regla.generaCosto) {
        if (
          regla.deposito === "resta" ||
          regla.consig === "vender" ||
          (regla.deposito === "ajuste" && it.cantidad < 0) ||
          regla.impacto === "co_branding"
        ) {
          costo = round2(abs * ppp);
        }
      }

      const [item] = await tx
        .insert(movimientoItems)
        .values({
          movimientoId: mov.id,
          productoId: it.productoId,
          cantidad: it.cantidad,
          precioNeto: regla.pidePrecio ? String(p.precioNeto) : null,
          precioBruto: regla.pidePrecio ? String(p.precioBruto) : null,
          precioAncla: p.ancla,
          ingresoNeto: String(ing),
          costo: String(costo),
          consignacionId: consignacionRef,
          apto: regla.consig === "devolver" ? it.apto !== false : null,
        })
        .returning({ id: movimientoItems.id });

      for (const t of tomasLote) {
        await tx.insert(movimientoItemLotes).values({
          itemId: item.id,
          loteId: t.loteId,
          cantidad: t.cantidad,
        });
      }
    }

    // Venta a crédito: la deuda en la cuenta corriente nace con el comprobante
    // (adenda v1.12 §4, D-87). La arma generarAsientoMovimiento cuando la venta
    // deja de estar pendiente de facturar.
    void totalCredito;

    // Remito de la entrega en consignación (§7): numeración correlativa por PV.
    let remitoId: string | null = null;
    if (regla.consig === "entregar" && clienteId && lineasRemito.length) {
      remitoId = await crearRemito(tx, {
        clienteId,
        movimientoId: mov.id,
        fecha: data.fecha,
        rendirAntesDe,
        observaciones: data.observaciones,
        lineas: lineasRemito,
        tipo: cfgConsig?.remitoTipo ?? "X",
        actorId,
      });
    }

    // Factura externa cargada en el alta (§3.3): mismas validaciones que desde la lista.
    if (comprobante === "externa" && data.externa) {
      const cli = await clienteDeMovimiento(tx, mov.id);
      const v = await validarExterna(tx, mov.id, data.externa, cli);
      if (v.errores.length)
        return { ok: false as const, error: v.errores.join(" ") };
      await guardarExterna(
        tx,
        mov.id,
        data.externa,
        actorId,
        data.externa.pdfPath ?? null,
      );
    }

    // Asiento contable de partida doble (lee el estado: pendiente → sin asiento
    // hasta el comprobante, D-87; sin comprobante → sin IVA débito).
    await generarAsientoMovimiento(tx, mov.id, actorId);
    if (comprobante && comprobante !== "sistema")
      await imputarCreditoACuenta(tx, mov.id, actorId);

    return { ok: true as const, id: mov.id, clienteId, remitoId };
  })();

  if (!result.ok) return result;

  return {
    ok: true,
    id: result.id,
    clienteId: result.clienteId ?? null,
    remitoId: result.remitoId,
    datos: {
      tipo: data.tipo,
      items: data.items.length,
      ...(comprobante
        ? {
            estadoFacturacion: estadoInicial(comprobante),
            ...(comprobante === "externa" && data.externa
              ? {
                  comprobante: numeroComprobante(
                    data.externa.tipoComprobante,
                    Number(data.externa.puntoVenta),
                    Number(data.externa.numero),
                  ),
                }
              : {}),
          }
        : {}),
      ...(meta.rendicionId ? { rendicionId: meta.rendicionId } : {}),
      ...(result.remitoId ? { remitoId: result.remitoId } : {}),
    },
  };
}
