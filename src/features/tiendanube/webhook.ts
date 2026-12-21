import { importesPedido } from "./importes";
import { actualizarVentaTienda, cancelarVentaTienda } from "./venta";
import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  clientes,
  integraciones,
  movimientos,
  pedidosTiendanube,
  preciosVenta,
  productos,
} from "@/db/schema";
import { crearMovimientoComo } from "@/features/movimientos/lib/crear";
import { registrarAuditoria } from "@/lib/audit";
import { round2 } from "@/lib/stock";
import { getOrder, getOrdersDesde, listWebhooks, type TNOrder } from "./api";
import { componentesDeCombo } from "./combos";
import { credencialesTN, PROVEEDOR } from "./queries";

const IVA = 1.21;
const CLIENTE_TN = "Consumidor final (Tienda Nube)";

/**
 * Verifica el header `x-linkedstore-hmac-sha256` contra el cuerpo crudo.
 * Tiendanube lo manda en HEX (su ejemplo usa `hash_hmac` de PHP); se acepta
 * también base64 por las dudas. Antes solo se comparaba en base64 y todos los
 * pedidos desde el #152 quedaban rechazados con 401.
 */
export function verificarFirma(rawBody: string, firma: string | null): boolean {
  const secret = process.env.TIENDANUBE_CLIENT_SECRET;
  if (!secret || !firma) return false;
  const mac = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const recibida = firma.trim();
  const iguales = (esperado: string, dado: string) => {
    const a = Buffer.from(esperado);
    const b = Buffer.from(dado);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const ok =
    iguales(mac.toString("hex"), recibida.toLowerCase()) ||
    iguales(mac.toString("base64"), recibida);
  if (!ok) {
    // Sin datos sensibles: solo el formato, para diagnosticar.
    const formato = /^[0-9a-f]{64}$/i.test(recibida)
      ? "hex"
      : /^[A-Za-z0-9+/]{43}=$/.test(recibida)
        ? "base64"
        : "otro";
    console.warn(
      `webhook tiendanube: firma no coincide (formato ${formato}, largo ${recibida.length})`,
    );
  }
  return ok;
}

type Resultado =
  | { ok: true; resultado: ResultadoPedido; movimientoId: string | null }
  | { ok: false; error: string };

const PAGO_LABEL: Record<string, string> = {
  pending: "pendiente",
  authorized: "autorizado (sin acreditar)",
  abandoned: "abandonado",
  voided: "anulado",
  refunded: "devuelto",
};

/**
 * Procesa un pedido de Tienda Nube (webhook, control diario o reproceso manual):
 * lo trae por API, lo carga como venta pendiente de facturar y deja registro de
 * qué pasó en `pedidos_tiendanube`. Nada se descarta en silencio: lo que no se
 * puede cargar queda "sin cargar" con el motivo, a la vista en /tiendanube.
 */
export async function procesarPedido(
  orderId: number,
  origen = "webhook",
): Promise<Resultado> {
  const cred = await credencialesTN();
  if (!cred) {
    const error = "La integración con Tienda Nube no está conectada.";
    await registrarPedido(orderId, { resultado: "error", error }, origen);
    return { ok: false, error };
  }

  let order: TNOrder;
  try {
    order = await getOrder(cred.storeId, cred.token, orderId);
  } catch (e) {
    const error = `No se pudo leer el pedido en Tienda Nube: ${e instanceof Error ? e.message : String(e)}`;
    await registrarPedido(orderId, { resultado: "error", error }, origen);
    return { ok: false, error };
  }

  const base = {
    pedidoJson: JSON.stringify(order),
    numero: order.number,
    fechaPedido: order.created_at.slice(0, 10),
    comprador: order.contact_name ?? null,
    total: String(Number(order.total) || 0),
    estadoPago: order.payment_status,
    estadoTienda: order.status,
  };
  const avisos: string[] = [];
  if (order.payment_status !== "paid")
    avisos.push(
      `Pago ${PAGO_LABEL[order.payment_status] ?? order.payment_status} en Tienda Nube: confirmá el cobro antes de facturar.`,
    );

  const externo = `tiendanube:${orderId}`;
  const yaExiste = await db.query.movimientos.findFirst({
    where: eq(movimientos.origenExterno, externo),
    columns: { id: true },
  });
  if (order.status === "cancelled") {
    const cancelada = yaExiste ? await cancelarVentaTienda(yaExiste.id) : true;
    await registrarPedido(
      orderId,
      {
        ...base,
        resultado: cancelada ? "cancelado" : "cargado_con_aviso",
        movimientoId: yaExiste?.id,
        avisos: cancelada
          ? [
              "Pedido cancelado; la venta pendiente se anuló completa cuando correspondía.",
            ]
          : [
              "Cancelado en Tienda Nube con comprobante emitido: requiere nota de crédito por productos y envío.",
            ],
        error: null,
      },
      origen,
    );
    return {
      ok: true,
      resultado: cancelada ? "cancelado" : "cargado_con_aviso",
      movimientoId: yaExiste?.id ?? null,
    };
  }

  // Reunir los SKU objetivo: líneas simples + componentes de cada combo.
  const skusObjetivo = new Set<string>();
  for (const l of order.products) {
    const comps = componentesDeCombo(l.sku);
    if (comps) comps.forEach((c) => skusObjetivo.add(c.sku.toLowerCase()));
    else if (l.sku) skusObjetivo.add(l.sku.toLowerCase());
  }

  // Resolver SKU -> producto y traer el precio retail vigente de cada uno
  // (se usa para repartir el precio de un combo entre sus componentes).
  const prods = skusObjetivo.size
    ? await db
        .select({ id: productos.id, sku: productos.sku })
        .from(productos)
        .where(
          and(
            eq(productos.esInsumo, false),
            sql`lower(${productos.sku}) in (${sql.join(
              [...skusObjetivo].map((s) => sql`${s}`),
              sql`, `,
            )})`,
          ),
        )
    : [];
  const idPorSku = new Map(prods.map((p) => [p.sku.toLowerCase(), p.id]));

  const retailPorSku = new Map<string, number>();
  if (prods.length) {
    const idToSku = new Map(prods.map((p) => [p.id, p.sku.toLowerCase()]));
    const precios = await db
      .select({
        productoId: preciosVenta.productoId,
        precioNeto: preciosVenta.precioNeto,
      })
      .from(preciosVenta)
      .where(
        and(
          isNull(preciosVenta.vigenteHasta),
          eq(preciosVenta.tipoLista, "retail"),
          sql`${preciosVenta.productoId} in (${sql.join(
            prods.map((p) => sql`${p.id}`),
            sql`, `,
          )})`,
        ),
      );
    for (const pr of precios) {
      const sku = idToSku.get(pr.productoId);
      if (sku) retailPorSku.set(sku, Number(pr.precioNeto));
    }
  }

  // Aplanar cada línea del pedido en subrenglones a nivel producto del
  // sistema, resolviendo combos. Tiendanube guarda el precio con IVA.
  type Sub = {
    pid: string;
    cantidad: number;
    netoUnit: number;
    brutoUnit?: number;
  };
  const subs: Sub[] = [];
  const sinMapear: string[] = [];

  // Descuento del pedido (cupón, medio de pago): se reparte proporcional entre
  // los renglones para que la venta quede por lo que se cobró. El envío no es
  // venta de producto y no entra.
  const fin = importesPedido(order),
    descuento = fin.descuento;
  const precioCobrado = (index: number, cantidad: number) =>
    round2(fin.objetivos[index] / cantidad);

  for (const [lineIndex, l] of order.products.entries()) {
    const comps = componentesDeCombo(l.sku);
    if (comps) {
      const netoComboUnit = precioCobrado(lineIndex, l.quantity);
      const netosUnit = repartirCombo(netoComboUnit, comps, retailPorSku);
      comps.forEach((c, i) => {
        const pid = idPorSku.get(c.sku.toLowerCase());
        if (!pid) {
          sinMapear.push(`${l.name} → componente ${c.sku} sin producto`);
          return;
        }
        subs.push({
          pid,
          cantidad: l.quantity * c.cantidad,
          netoUnit: round2(netosUnit[i] / IVA),
          brutoUnit: netosUnit[i],
        });
      });
      continue;
    }
    const pid = l.sku ? idPorSku.get(l.sku.toLowerCase()) : undefined;
    if (!pid) {
      sinMapear.push(`${l.name}${l.sku ? ` (SKU ${l.sku})` : " (sin SKU)"}`);
      continue;
    }
    subs.push({
      pid,
      cantidad: l.quantity,
      netoUnit: round2(precioCobrado(lineIndex, l.quantity) / IVA),
      // Adenda v1.7: el precio de Tienda Nube ya es con IVA → es el ancla.
      brutoUnit: precioCobrado(lineIndex, l.quantity),
    });
  }

  // Fusionar subrenglones por producto (precio neto por unidad = promedio
  // ponderado por cantidad).
  const porProducto = new Map<
    string,
    { cantidad: number; netoTotal: number; brutos: Set<number> }
  >();
  for (const s of subs) {
    const e = porProducto.get(s.pid) ?? {
      cantidad: 0,
      netoTotal: 0,
      brutos: new Set<number>(),
    };
    e.cantidad += s.cantidad;
    e.netoTotal += s.cantidad * s.netoUnit;
    e.brutos.add(s.brutoUnit ?? NaN);
    porProducto.set(s.pid, e);
  }
  const items = [...porProducto.entries()].map(([productoId, e]) => {
    // Un único precio con IVA (sin combos mezclados) → se guarda ese bruto como ancla.
    const [bruto] = [...e.brutos];
    return e.brutos.size === 1 && Number.isFinite(bruto)
      ? {
          productoId,
          cantidad: e.cantidad,
          precioBruto: bruto,
          precioAncla: "bruto" as const,
        }
      : {
          productoId,
          cantidad: e.cantidad,
          precioNeto: round2(e.netoTotal / e.cantidad),
        };
  });

  if (items.length === 0) {
    // Ningún renglón coincide con un producto del sistema: no se puede armar la
    // venta (no hay qué descontar de stock), pero queda registrado y a la vista.
    await registrarPedido(
      orderId,
      {
        ...base,
        resultado: "sin_cargar",
        avisos: [
          ...sinMapear.map(
            (l) =>
              `Línea sin mapear: ${l}. Cargá ese SKU en el producto (o en combos) y tocá "Reprocesar".`,
          ),
          ...avisos,
        ],
        error: null,
      },
      origen,
    );
    return { ok: true, resultado: "sin_cargar", movimientoId: null };
  }
  for (const l of sinMapear)
    avisos.unshift(
      `Línea sin mapear: ${l}. No entró en la venta: agregala editando la venta en Movimientos.`,
    );

  const clienteId = await clienteDelPedido(
    order.contact_name ?? order.customer?.name ?? null,
    order.contact_email ?? order.customer?.email ?? null,
    order.contact_identification ?? order.customer?.identification ?? null,
    order.customer?.id ?? -order.id,
  );

  const cierre = round2(
    items.reduce(
      (a, i) =>
        a + i.cantidad * (i.precioBruto ?? round2((i.precioNeto ?? 0) * IVA)),
      0,
    ) +
      fin.envio -
      fin.total,
  );
  if (Math.abs(cierre) > 0.05)
    avisos.push(
      `El total no cierra (diferencia $ ${cierre.toFixed(2)}). Revisá productos, descuentos y envío antes de facturar.`,
    );
  if (yaExiste) {
    avisos.push(
      ...(await actualizarVentaTienda(
        yaExiste.id,
        fin,
        items,
        clienteId,
        origen,
      )),
    );
    const resultado: ResultadoPedido = avisos.length
      ? "cargado_con_aviso"
      : "cargado";
    await registrarPedido(
      orderId,
      { ...base, resultado, avisos, error: null, movimientoId: yaExiste.id },
      origen,
    );
    return { ok: true, resultado, movimientoId: yaExiste.id };
  }

  const res = await crearMovimientoComo(
    {
      envioCobradoBruto: fin.envio,
      envioDescripcion: fin.descripcion,
      tipo: "venta",
      fecha: order.created_at.slice(0, 10),
      clienteId,
      medioPago: "tienda_nube",
      loteId: "",
      observaciones: `Tiendanube #${order.number}${
        descuento > 0
          ? ` · descuento ${descuento.toFixed(2).replace(".", ",")}`
          : ""
      }${sinMapear.length ? ` · ${sinMapear.length} línea(s) sin mapear` : ""}${
        order.payment_status !== "paid"
          ? ` · pago ${PAGO_LABEL[order.payment_status] ?? order.payment_status}`
          : ""
      }`,
      items,
    },
    null,
    {
      origen: "tiendanube",
      origenExterno: externo,
      envioCostoTienda: fin.costoTienda,
      tiendanubeTotal: fin.total,
    },
  ).catch((e: unknown) => ({
    ok: false as const,
    error: e instanceof Error ? e.message : String(e),
  }));

  if (!res.ok) {
    // Webhooks simultáneos (order/created + order/paid): si el otro ya la cargó,
    // no es un error.
    const otro = await db.query.movimientos.findFirst({
      where: eq(movimientos.origenExterno, externo),
      columns: { id: true },
    });
    if (otro) {
      const resultado: ResultadoPedido = avisos.length
        ? "cargado_con_aviso"
        : "cargado";
      await registrarPedido(
        orderId,
        { ...base, resultado, avisos, error: null, movimientoId: otro.id },
        origen,
      );
      return { ok: true, resultado, movimientoId: otro.id };
    }
    await registrarPedido(
      orderId,
      {
        ...base,
        resultado: "error",
        avisos,
        error: `No se pudo cargar la venta: ${res.error}`,
      },
      origen,
    );
    return { ok: false, error: res.error };
  }

  await registrarAuditoria({
    actorId: null,
    accion: "crear",
    entidad: "movimiento",
    entidadId: res.id,
    datos: { origen: "tiendanube", pedido: order.number, sinMapear },
  });

  // Adenda v1.5 §7: la venta de Tienda Nube entra PENDIENTE de facturar, como
  // cualquier otra. Nunca se factura sola: la emite Nati con el botón (o la carga
  // como externa si ya la hizo en ARCA). El contador de Inicio se la muestra.
  const resultado: ResultadoPedido = avisos.length
    ? "cargado_con_aviso"
    : "cargado";
  await registrarPedido(
    orderId,
    { ...base, resultado, avisos, error: null, movimientoId: res.id },
    origen,
  );
  return { ok: true, resultado, movimientoId: res.id };
}

export type ResultadoPedido =
  "cargado" | "cargado_con_aviso" | "sin_cargar" | "cancelado" | "error";

function leerAvisos(s: string | null | undefined): string[] {
  try {
    const v = JSON.parse(s ?? "[]");
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Deja constancia del pedido y de qué se hizo con él. Si los avisos cambian,
 * vuelve a quedar "sin revisar" para que aparezca de nuevo en Inicio.
 */
export async function registrarPedido(
  orderId: number,
  d: {
    pedidoJson?: string;
    resultado: ResultadoPedido;
    numero?: number;
    fechaPedido?: string;
    comprador?: string | null;
    total?: string;
    estadoPago?: string;
    estadoTienda?: string;
    avisos?: string[];
    error?: string | null;
    movimientoId?: string | null;
  },
  origen: string,
) {
  const previo = await db.query.pedidosTiendanube.findFirst({
    where: eq(pedidosTiendanube.orderId, String(orderId)),
  });
  const avisos = JSON.stringify(d.avisos ?? leerAvisos(previo?.avisos));
  const cambio =
    !previo ||
    previo.avisos !== avisos ||
    previo.resultado !== d.resultado ||
    (previo.error ?? null) !== (d.error ?? null);
  const datos = {
    pedidoJson: d.pedidoJson ?? previo?.pedidoJson,
    resultado: d.resultado,
    avisos,
    error: d.error === undefined ? (previo?.error ?? null) : d.error,
    ultimoOrigen: origen,
    ...(d.numero !== undefined ? { numero: d.numero } : {}),
    ...(d.fechaPedido !== undefined ? { fechaPedido: d.fechaPedido } : {}),
    ...(d.comprador !== undefined ? { comprador: d.comprador } : {}),
    ...(d.total !== undefined ? { total: d.total } : {}),
    ...(d.estadoPago !== undefined ? { estadoPago: d.estadoPago } : {}),
    ...(d.estadoTienda !== undefined ? { estadoTienda: d.estadoTienda } : {}),
    ...(d.movimientoId !== undefined ? { movimientoId: d.movimientoId } : {}),
  };
  if (!previo) {
    await db
      .insert(pedidosTiendanube)
      .values({ orderId: String(orderId), ...datos })
      .onConflictDoNothing();
    return;
  }
  await db
    .update(pedidosTiendanube)
    .set({
      ...datos,
      intentos: sql`${pedidosTiendanube.intentos} + 1`,
      ...(cambio ? { revisadoPor: null, revisadoEn: null } : {}),
    })
    .where(eq(pedidosTiendanube.id, previo.id));
}

/** Último webhook recibido / firmas rechazadas (para el estado de la integración). */
export async function anotarEventoIntegracion(
  campo: "ultimoWebhook" | "firmaInvalida",
  valor: Record<string, unknown>,
) {
  const row = await db.query.integraciones.findFirst({
    where: eq(integraciones.proveedor, PROVEEDOR),
  });
  if (!row) return;
  const datos = row.datos ? safeParse(row.datos) : {};
  const prev = (datos[campo] as Record<string, unknown> | undefined) ?? {};
  datos[campo] = {
    ...valor,
    fecha: new Date().toISOString(),
    ...(campo === "firmaInvalida"
      ? { veces: (Number(prev.veces) || 0) + 1 }
      : {}),
  };
  await db
    .update(integraciones)
    .set({ datos: JSON.stringify(datos) })
    .where(eq(integraciones.proveedor, PROVEEDOR));
}

/**
 * Cliente de la venta online. Si el comprador cargó DNI/CUIT en el checkout,
 * se busca (o crea) un cliente con ese documento: así la factura de AFIP sale
 * identificando al comprador. Sin documento, queda el genérico "Consumidor
 * final (Tienda Nube)". Devuelve "" si ni el genérico existe.
 */
async function clienteDelPedido(
  nombre: string | null,
  email: string | null,
  identificacion: string | null,
  customerId?: number,
): Promise<string> {
  const doc = (identificacion ?? "").replace(/\D/g, "");
  // DNI (7-8 dígitos) o CUIT (11); cualquier otra cosa se ignora.
  if (doc.length === 7 || doc.length === 8 || doc.length === 11) {
    const existente = await db.query.clientes.findFirst({
      where: eq(clientes.docNumero, doc),
      columns: { id: true },
    });
    if (existente) return existente.id;

    const [nuevo] = await db
      .insert(clientes)
      .values({
        razonSocial: nombre?.trim() || `Comprador Tienda Nube ${doc}`,
        tipo: "particular",
        mailContacto: email || null,
        docTipo: doc.length === 11 ? "cuit" : "dni",
        docNumero: doc,
        canal: "Tienda Nube",
        condicionIva: "consumidor_final",
        notas: "Alta automática desde Tienda Nube",
      })
      .returning({ id: clientes.id });
    return nuevo.id;
  }

  if (nombre?.trim() || email || customerId) {
    const marca = customerId ? `Tienda Nube customer:${customerId}` : null;
    const [existente] = await db
      .select({ id: clientes.id })
      .from(clientes)
      .where(
        marca
          ? eq(clientes.notas, marca)
          : email
            ? sql`lower(${clientes.mailContacto})=lower(${email})`
            : sql`false`,
      )
      .limit(1);
    if (existente) return existente.id;
    const [nuevo] = await db
      .insert(clientes)
      .values({
        razonSocial: nombre?.trim() || email || "Comprador Tienda Nube",
        tipo: "particular",
        mailContacto: email,
        docTipo: "sin_doc",
        canal: "Tienda Nube",
        notas:
          marca ??
          "Alta automática desde Tienda Nube; completar identificación",
      })
      .returning({ id: clientes.id });
    return nuevo.id;
  }
  const generico = await db.query.clientes.findFirst({
    where: sql`lower(${clientes.razonSocial}) = lower(${CLIENTE_TN})`,
    columns: { id: true },
  });
  return generico?.id ?? "";
}

/**
 * Reparte el precio neto de un combo (por unidad) entre sus componentes,
 * ponderando por el precio retail vigente de cada uno; si no hay precios,
 * reparte por cantidad de unidades. El redondeo sobrante se ajusta en el
 * último componente para que la suma cuadre. Devuelve el neto POR UNIDAD
 * de cada componente.
 */
function repartirCombo(
  netoComboUnit: number,
  comps: { sku: string; cantidad: number }[],
  retailPorSku: Map<string, number>,
): number[] {
  const pesos = comps.map(
    (c) => (retailPorSku.get(c.sku.toLowerCase()) ?? 0) * c.cantidad,
  );
  const base = pesos.some((p) => p > 0) ? pesos : comps.map((c) => c.cantidad);
  const sumaBase = base.reduce((a, b) => a + b, 0) || 1;

  const totales: number[] = [];
  let acumulado = 0;
  for (let i = 0; i < comps.length; i++) {
    const total =
      i < comps.length - 1
        ? round2((netoComboUnit * base[i]) / sumaBase)
        : round2(netoComboUnit - acumulado);
    totales.push(total);
    acumulado += total;
  }
  return totales.map((t, i) => round2(t / comps[i].cantidad));
}

function safeParse(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

/**
 * Control contra la tienda: trae los pedidos de los últimos `dias` y procesa los
 * que el sistema no tiene (webhook perdido), los que quedaron con error o sin
 * cargar, y los que cambiaron de estado de pago o se cancelaron. Lo corre el
 * cron diario y el botón "Controlar contra Tienda Nube".
 */
export async function controlarPedidos(dias = 60, origen = "control_diario") {
  const cred = await credencialesTN();
  if (!cred)
    throw new Error("La integración con Tienda Nube no está conectada.");
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();
  const [enTienda, registrados, webhooks] = await Promise.all([
    getOrdersDesde(cred.storeId, cred.token, desde),
    db.select().from(pedidosTiendanube),
    listWebhooks(cred.storeId, cred.token).catch(() => null),
  ]);
  const porId = new Map(registrados.map((r) => [r.orderId, r]));
  let procesados = 0,
    nuevos = 0,
    errores = 0;
  for (const o of enTienda) {
    const r = porId.get(String(o.id));
    const hayQue =
      r?.estadoTienda !== "cancelled" ||
      !r ||
      r.resultado === "error" ||
      r.resultado === "sin_cargar" ||
      (r.estadoPago ?? "") !== o.payment_status ||
      (r.estadoTienda ?? "") !== o.status;
    if (!hayQue) continue;
    procesados++;
    if (!r) nuevos++;
    const res = await procesarPedido(o.id, origen);
    if (!res.ok) errores++;
  }
  const resumen = {
    enTienda: enTienda.length,
    procesados,
    nuevos,
    errores,
    /** Eventos registrados en la tienda que apuntan a este sistema (null = no se pudo leer). */
    webhooks: webhooks
      ? webhooks
          .filter((w) => w.url.includes("/api/tiendanube/webhook"))
          .map((w) => ({ evento: w.event, url: w.url }))
      : null,
    fecha: new Date().toISOString(),
  };
  const row = await db.query.integraciones.findFirst({
    where: eq(integraciones.proveedor, PROVEEDOR),
  });
  if (row) {
    const datos = row.datos ? safeParse(row.datos) : {};
    datos.ultimoControl = resumen;
    await db
      .update(integraciones)
      .set({ datos: JSON.stringify(datos) })
      .where(eq(integraciones.proveedor, PROVEEDOR));
  }
  return resumen;
}
