import "server-only";

import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  asientoLineas,
  clientes,
  conteosStock,
  cuentasTesoreria,
  extractoLineas,
  inicioVistos,
  movimientos,
  movimientosTesoreria,
  ordenesProduccion,
  pedidosTiendanube,
  perfiles,
  puntosControl,
} from "@/db/schema";
import { consignacionesPorCliente } from "@/features/consignaciones/queries";
import type { ClienteConsignacion } from "@/features/consignaciones/schema";
import { clientesIncompletos, seguimiento } from "@/features/seguimiento/queries";
import { ETAPA, esActivo, type ProspectoVista, type TipoAccion } from "@/features/seguimiento/schema";
import { listStockProductos, type StockProducto } from "@/features/stock/queries";
import { hoyStock } from "@/features/stock/schema";
import { pendientes } from "@/features/tesoreria/lib/ledger";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";

import {
  firmaLinea,
  ordenarLineas,
  RESPONSABLE_TAREA,
  urgenciaPorFecha,
  type Aviso,
  type LineaInicio,
  type Numero,
} from "./schema";

/* Inicio (adenda v1.14) no tiene reglas propias (D-104): cada fuente de abajo
 * usa la regla del módulo del que sale (umbrales, días de aviso, plazos). */

type Perfil = { id: string; nombre: string };
type Pendientes = Awaited<ReturnType<typeof pendientes>>;

const sumarDias = (iso: string, d: number) => {
  const x = new Date(`${iso}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + d);
  return x.toISOString().slice(0, 10);
};
const diasEntre = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const plural = (n: number, s: string, p = `${s}s`) => `${fmtNumber(n)} ${n === 1 ? s : p}`;
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const lista = (xs: string[], max = 3) =>
  xs.slice(0, max).join(" · ") + (xs.length > max ? ` y ${xs.length - max} más` : "");

/** Perfil de la socia que lleva una tarea (nombre que empieza así: "Nati" → Natividad). */
function perfilDe(perfilesActivos: Perfil[], nombre: string | null | undefined): Perfil | null {
  if (!nombre) return null;
  const n = nombre.trim().toLowerCase();
  return (
    perfilesActivos.find((p) => p.nombre.toLowerCase() === n) ??
    perfilesActivos.find((p) => p.nombre.toLowerCase().startsWith(n)) ??
    null
  );
}

function asignar(p: Perfil | null) {
  return { responsableId: p?.id ?? null, responsable: p?.nombre ?? null };
}

/* ── Fuentes de "Para hacer hoy" ── */

async function lineasFacturacion(perfilesActivos: Perfil[], hoy: string): Promise<LineaInicio[]> {
  const [ventas, sinEnviar] = await Promise.all([
    db
      .select({
        id: movimientos.id,
        fecha: movimientos.fecha,
        origen: movimientos.origen,
        rendicionId: movimientos.rendicionId,
        // N.º de pedido que ve la tienda (#158), no el id interno.
        numeroTn: pedidosTiendanube.numero,
      })
      .from(movimientos)
      .leftJoin(pedidosTiendanube, eq(pedidosTiendanube.movimientoId, movimientos.id))
      .where(and(eq(movimientos.estadoFacturacion, "pendiente"), eq(movimientos.estado, "vigente")))
      .orderBy(asc(movimientos.fecha)),
    db.execute<{ id: string; cliente: string | null; tieneMail: boolean; emitida: string }>(sql`
      select f.id, c.razon_social as cliente,
        (coalesce(c.mail_facturacion, c.mail_contacto, '') <> '') as "tieneMail",
        coalesce(f.fecha_emision, f.created_at::date)::text as emitida
      from facturas f
      left join movimientos m on m.id = f.movimiento_id
      left join clientes c on c.id = coalesce(f.cliente_id, m.cliente_id)
      where f.enviada = false and f.origen = 'sistema'
      order by emitida`),
  ]);
  const quien = asignar(perfilDe(perfilesActivos, RESPONSABLE_TAREA.facturacion));
  const out: LineaInicio[] = [];
  if (ventas.length) {
    const tn = ventas.filter((v) => v.origen === "tiendanube");
    const rend = ventas.filter((v) => v.rendicionId && v.origen !== "tiendanube");
    const man = ventas.length - tn.length - rend.length;
    const partes = [
      tn.length
        ? `${tn.length} de Tienda Nube${tn.some((v) => v.numeroTn) ? ` (${lista(tn.filter((v) => v.numeroTn).map((v) => `#${v.numeroTn}`), 4)})` : ""}`
        : null,
      rend.length ? `${rend.length} de rendiciones de consignación` : null,
      man ? `${man} ${man === 1 ? "manual" : "manuales"}` : null,
    ].filter(Boolean);
    const masVieja = ventas[0].fecha;
    out.push({
      tipo: "ventas_sin_facturar",
      clave: "resumen",
      modulo: "Facturación",
      icono: "🧾",
      titulo: `${plural(ventas.length, "venta")} sin facturar`,
      detalle: `${partes.join(", ")} · hasta que no se facturen no están en Contabilidad ni en Cobranzas`,
      ...quien,
      fecha: masVieja,
      // Un pendiente abierto es de hoy; si viene de un mes anterior, ya está vencido.
      urgencia: masVieja < `${hoy.slice(0, 7)}-01` ? "VENCIDO" : "HOY",
      href: "/movimientos?fact=pendientes",
      boton: "Facturar",
    });
  }
  if (sinEnviar.length) {
    const sinMail = sinEnviar.filter((f) => !f.tieneMail);
    const conError = sinEnviar.filter((f) => f.tieneMail);
    out.push({
      tipo: "facturas_sin_enviar",
      clave: "resumen",
      modulo: "Facturación",
      icono: "✉️",
      titulo: `${plural(sinEnviar.length, "factura")} sin enviar`,
      detalle: [
        sinMail.length ? `${lista(sinMail.map((f) => f.cliente ?? "sin cliente"))} (sin mail)` : null,
        conError.length ? `${lista(conError.map((f) => f.cliente ?? "sin cliente"))} (no se envió: reintentar)` : null,
      ]
        .filter(Boolean)
        .join(" · "),
      ...quien,
      fecha: sinEnviar[0].emitida,
      urgencia: "HOY",
      href: "/facturacion?tab=comprobantes&envio=pendiente",
      boton: "Ver",
    });
  }
  return out;
}

async function lineasConsignaciones(
  perfilesActivos: Perfil[],
  cs: ClienteConsignacion[],
  hoy: string,
): Promise<LineaInicio[]> {
  const porRendir = cs.filter((c) => c.estado === "para_rendir" || c.estado === "rendir_pronto");
  if (!porRendir.length) return [];
  const socias = await db
    .select({ id: clientes.id, socia: clientes.sociaResponsable })
    .from(clientes)
    .where(inArray(clientes.id, porRendir.map((c) => c.clienteId)));
  return porRendir.map((c) => {
    const d = diasEntre(hoy, c.plazoMasProximo);
    const productos = [...new Set(c.lineas.map((l) => l.producto))];
    return {
      tipo: "consignacion_rendir",
      clave: c.clienteId,
      modulo: "Consignaciones",
      icono: "📦",
      titulo: `Rendir con ${c.cliente}`,
      detalle: [
        d < 0 ? `plazo vencido hace ${plural(-d, "día")}` : d === 0 ? "el plazo vence hoy" : `rendir antes del ${fmtDate(c.plazoMasProximo)} (en ${plural(d, "día")})`,
        `${plural(c.unidades, "unidad", "unidades")} afuera`,
        lista(productos, 2),
      ].join(" · "),
      ...asignar(perfilDe(perfilesActivos, socias.find((s) => s.id === c.clienteId)?.socia)),
      fecha: c.plazoMasProximo,
      urgencia: urgenciaPorFecha(c.plazoMasProximo, hoy),
      href: `/consignaciones?rendir=${c.clienteId}`,
      boton: "Rendir",
    };
  });
}

async function lineasTiendanube(perfilesActivos: Perfil[]): Promise<LineaInicio[]> {
  const ps = await db
    .select({
      numero: pedidosTiendanube.numero,
      resultado: pedidosTiendanube.resultado,
      avisos: pedidosTiendanube.avisos,
      error: pedidosTiendanube.error,
      creado: pedidosTiendanube.createdAt,
    })
    .from(pedidosTiendanube)
    .where(
      and(
        inArray(pedidosTiendanube.resultado, ["cargado_con_aviso", "sin_cargar", "error"]),
        isNull(pedidosTiendanube.revisadoEn),
      ),
    )
    .orderBy(asc(pedidosTiendanube.createdAt));
  if (!ps.length) return [];
  const motivo = (p: (typeof ps)[number]) => {
    let avisos: string[] = [];
    try {
      avisos = JSON.parse(p.avisos) as string[];
    } catch {}
    return `#${p.numero ?? "?"} ${avisos[0] ?? p.error ?? (p.resultado === "sin_cargar" ? "sin cargar" : "con error")}`.slice(0, 90);
  };
  return [
    {
      tipo: "tiendanube_error",
      clave: "resumen",
      modulo: "Tienda Nube",
      icono: "🛒",
      titulo: `${plural(ps.length, "pedido")} de Tienda Nube para revisar`,
      detalle: lista(ps.map(motivo), 2),
      ...asignar(perfilDe(perfilesActivos, RESPONSABLE_TAREA.tiendanube)),
      fecha: ps[0].creado.toISOString().slice(0, 10),
      urgencia: "HOY",
      href: "/tiendanube",
      boton: "Ver",
    },
  ];
}

const VERBO: Record<TipoAccion, string> = {
  VISITA: "Visitar a",
  LLAMADA: "Llamar a",
  MENSAJE: "Escribirle a",
  MUESTRA: "Llevar muestras a",
  PRESENTACION: "Presentación a",
  SEGUIMIENTO: "Seguimiento con",
  CAMBIO_ETAPA: "Seguimiento con",
};

function lineasSeguimiento(ps: ProspectoVista[], hoy: string): LineaInicio[] {
  return ps
    .filter((p) => esActivo(p.etapa) && p.proxima && p.proxima.fecha <= hoy)
    .map((p) => {
      const a = p.proxima!;
      const d = diasEntre(a.fecha, hoy);
      return {
        tipo: "seguimiento_accion",
        clave: a.id,
        modulo: "Seguimiento comercial",
        icono: a.tipo === "VISITA" ? "🚗" : a.tipo === "MENSAJE" ? "💬" : "📞",
        titulo: `${VERBO[a.tipo]} ${p.nombre}`,
        detalle: [
          a.nota,
          d > 0 ? `vencida hace ${plural(d, "día")}` : "para hoy",
          ETAPA[p.etapa].nombre,
          p.muestrasU ? `${plural(p.muestrasU, "muestra")} dejadas` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        responsableId: p.responsableId,
        responsable: p.responsable,
        fecha: a.fecha,
        urgencia: urgenciaPorFecha(a.fecha, hoy),
        href: `/seguimiento?p=${p.id}`,
        boton: "Abrir",
      };
    });
}

async function lineasStock(
  perfilesActivos: Perfil[],
  prods: StockProducto[],
  hoy: string,
): Promise<LineaInicio[]> {
  const out: LineaInicio[] = [];
  const conteos = await db
    .select({
      id: conteosStock.id,
      fecha: conteosStock.fecha,
      contados: conteosStock.lotesContados,
      usuarioId: conteosStock.usuarioId,
      usuario: perfiles.nombre,
    })
    .from(conteosStock)
    .innerJoin(perfiles, eq(perfiles.id, conteosStock.usuarioId))
    .where(eq(conteosStock.estado, "BORRADOR"));
  for (const c of conteos)
    out.push({
      tipo: "conteo_abierto",
      clave: c.id,
      modulo: "Stock",
      icono: "🔢",
      titulo: "Conteo de depósito a medias",
      detalle: `empezado el ${fmtDate(c.fecha)} por ${c.usuario}${c.contados ? ` · ${plural(c.contados, "lote")} contados` : ""} · mientras esté abierto, los movimientos pueden cambiar lo que se está contando`,
      responsableId: c.usuarioId,
      responsable: c.usuario,
      fecha: c.fecha,
      urgencia: "HOY",
      href: "/stock?tab=historial",
      boton: "Retomar",
    });
  const vencidos = prods.flatMap((p) =>
    p.lotes.filter((l) => l.estado === "vencido" && l.enDeposito > 0).map((l) => ({ ...l, producto: p.nombre })),
  );
  if (vencidos.length) {
    const u = vencidos.reduce((a, l) => a + l.enDeposito, 0);
    out.push({
      tipo: "lotes_vencidos",
      clave: "resumen",
      modulo: "Stock",
      icono: "🗑️",
      titulo: `Dar de baja ${fmtNumber(u)} u vencidas`,
      detalle: lista(vencidos.map((l) => `${l.producto} ${l.lote} (${l.enDeposito} u, venció ${fmtDate(l.vencimiento)})`), 2),
      ...asignar(perfilDe(perfilesActivos, RESPONSABLE_TAREA.stock)),
      fecha: vencidos.map((l) => l.vencimiento ?? hoy).sort()[0],
      urgencia: "VENCIDO",
      href: "/stock?tab=vencimientos",
      boton: "Dar de baja",
    });
  }
  return out;
}

function lineasPagos(perfilesActivos: Perfil[], p: Pendientes, hoy: string): LineaInicio[] {
  const quien = asignar(perfilDe(perfilesActivos, RESPONSABLE_TAREA.tesoreria));
  return p.compras
    .filter((c) => c.vence <= hoy)
    .map((c) => ({
      tipo: "pago_proveedor",
      clave: c.id,
      modulo: "Tesorería",
      icono: "🏦",
      titulo: `Pagar a ${c.nombre}`,
      detalle: `${c.numero} · ${fmtMoney(c.pendiente)} · ${c.vence === hoy ? "vence hoy" : `venció el ${fmtDate(c.vence)}`}`,
      ...quien,
      fecha: c.vence,
      urgencia: urgenciaPorFecha(c.vence, hoy),
      href: `/tesoreria?vista=pagos&accion=orden_pago&tercero=${c.terceroId}`,
      boton: "Pagar",
    }));
}

type Banco = {
  cuentaId: string | null;
  sinCruzarBanco: number;
  sinCruzarSistema: number;
  conciliadoHasta: { fecha: string; saldo: number } | null;
  ultimoExtracto: string | null;
};

async function estadoBanco(): Promise<Banco> {
  const bancos = await db
    .select({ id: cuentasTesoreria.id })
    .from(cuentasTesoreria)
    .where(and(eq(cuentasTesoreria.tipo, "BANCO"), eq(cuentasTesoreria.activa, true)));
  const ids = bancos.map((b) => b.id);
  if (!ids.length)
    return { cuentaId: null, sinCruzarBanco: 0, sinCruzarSistema: 0, conciliadoHasta: null, ultimoExtracto: null };
  const [[ext], [sis], [punto]] = await Promise.all([
    db
      .select({
        sinCruzar: sql<number>`count(*) filter (where ${extractoLineas.movimientoId} is null)::int`,
        ultimo: sql<string | null>`max(${extractoLineas.createdAt})::date::text`,
      })
      .from(extractoLineas)
      .where(inArray(extractoLineas.cuentaId, ids)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(movimientosTesoreria)
      .where(
        and(
          inArray(movimientosTesoreria.cuentaId, ids),
          isNull(movimientosTesoreria.extractoLineaId),
          eq(movimientosTesoreria.excluido, false),
        ),
      ),
    db
      .select({ fecha: puntosControl.fecha, saldo: puntosControl.saldo })
      .from(puntosControl)
      .where(and(inArray(puntosControl.cuentaId, ids), eq(puntosControl.estado, "cerrado")))
      .orderBy(desc(puntosControl.fecha))
      .limit(1),
  ]);
  return {
    cuentaId: ids[0],
    sinCruzarBanco: ext?.sinCruzar ?? 0,
    sinCruzarSistema: sis?.n ?? 0,
    conciliadoHasta: punto ? { fecha: punto.fecha, saldo: Number(punto.saldo) } : null,
    ultimoExtracto: ext?.ultimo ?? null,
  };
}

function lineasBanco(perfilesActivos: Perfil[], b: Banco, hoy: string): LineaInicio[] {
  if (!b.sinCruzarBanco) return [];
  return [
    {
      tipo: "banco_sin_cruzar",
      clave: "resumen",
      modulo: "Tesorería",
      icono: "🏦",
      titulo: `Cruzar ${plural(b.sinCruzarBanco, "línea")} del banco`,
      detalle: [
        b.conciliadoHasta ? `banco conciliado hasta el ${fmtDate(b.conciliadoHasta.fecha)}` : "sin punto de conciliación",
        b.ultimoExtracto ? `último extracto importado el ${fmtDate(b.ultimoExtracto)}` : null,
        b.sinCruzarSistema ? `${plural(b.sinCruzarSistema, "movimiento")} del sistema sin cruzar` : null,
      ]
        .filter(Boolean)
        .join(" · "),
      ...asignar(perfilDe(perfilesActivos, RESPONSABLE_TAREA.tesoreria)),
      fecha: hoy,
      urgencia: "NORMAL",
      href: "/tesoreria?vista=banco",
      boton: "Conciliar",
    },
  ];
}

async function lineasClientes(perfilesActivos: Perfil[], hoy: string): Promise<LineaInicio[]> {
  const cs = await clientesIncompletos();
  if (!cs.length) return [];
  return [
    {
      tipo: "clientes_incompletos",
      clave: "resumen",
      modulo: "Clientes",
      icono: "👤",
      titulo: `${plural(cs.length, "cliente")} con datos incompletos`,
      detalle: `${lista(cs.map((c) => c.nombre))} · falta CUIT o DNI: no se les puede facturar`,
      ...asignar(perfilDe(perfilesActivos, RESPONSABLE_TAREA.clientes)),
      fecha: hoy,
      urgencia: "NORMAL",
      href: "/clientes?incompletos=1",
      boton: "Completar",
    },
  ];
}

/* ── Avisos ── */

function avisoLotes(prods: StockProducto[]): Aviso {
  const ls = prods
    .flatMap((p) =>
      p.lotes
        .filter((l) => l.total > 0 && ["proximo", "urgente", "vencido"].includes(l.estado))
        .map((l) => ({ ...l, producto: p.nombre })),
    )
    .sort((a, b) => (a.vencimiento ?? "").localeCompare(b.vencimiento ?? ""));
  const punto = (e: string) => (e === "proximo" ? ("amarillo" as const) : ("rojo" as const));
  const filas: Aviso["filas"] = [];
  for (const l of ls) {
    if (l.enDeposito > 0)
      filas.push({
        texto: `${l.producto} · ${l.lote}`,
        dato: `${l.estado === "vencido" ? "venció" : "vence"} ${ddmm(l.vencimiento!)} · ${l.dias !== null && l.dias >= 0 ? `${l.dias} d · ` : ""}${fmtNumber(l.enDeposito)} u`,
        punto: punto(l.estado),
      });
    for (const c of l.clientes)
      filas.push({
        texto: `${l.producto} ${l.lote} en ${c.cliente}`,
        dato: `consignación · ${c.unidades} u · retirar`,
        punto: punto(l.estado),
      });
  }
  return {
    id: "lotes",
    titulo: "Lotes por vencer",
    href: "/stock?tab=vencimientos",
    tono: ls.some((l) => l.estado !== "proximo") ? "rojo" : ls.length ? "ambar" : "ok",
    filas: filas.slice(0, 3),
    vacio: "Ningún lote cerca del vencimiento.",
  };
}

async function avisoMinimos(prods: StockProducto[]): Promise<Aviso> {
  const bajo = prods.filter((p) => p.activo && p.estado !== "ok");
  const primero = bajo.find((p) => p.estado !== "cerca") ?? bajo[0];
  const [orden] = primero
    ? await db
        .select({ fecha: ordenesProduccion.fechaPrevista, u: ordenesProduccion.unidadesPlanificadas })
        .from(ordenesProduccion)
        .where(eq(ordenesProduccion.productoId, primero.id))
        .orderBy(desc(ordenesProduccion.fechaPrevista))
        .limit(1)
    : [];
  return {
    id: "minimos",
    titulo: "Stock bajo mínimo",
    href: "/stock",
    tono: bajo.some((p) => p.estado !== "cerca") ? "rojo" : bajo.length ? "ambar" : "ok",
    filas: bajo.slice(0, 2).map((p) => ({
      texto: p.nombre,
      dato: `${fmtNumber(p.enDeposito)} u · mínimo ${fmtNumber(p.minimo)}${p.estado === "cerca" ? " (cerca)" : ""}`,
      rojo: p.estado !== "cerca",
    })),
    extra: primero
      ? {
          texto: orden
            ? `Conviene planificar una orden: la última fue el ${fmtDate(orden.fecha)} (${fmtNumber(orden.u)} u).`
            : "Conviene planificar una orden de producción.",
          href: `/produccion?producto=${primero.id}`,
          label: "planificar →",
        }
      : undefined,
    vacio: "Todos los productos están por encima del mínimo.",
  };
}

function avisoConsignaciones(cs: ClienteConsignacion[], hoy: string): Aviso {
  const prox = [...cs].sort((a, b) => a.plazoMasProximo.localeCompare(b.plazoMasProximo)).slice(0, 2);
  const u = cs.reduce((a, c) => a + c.unidades, 0);
  const valor = cs.reduce((a, c) => a + c.valorCosto, 0);
  return {
    id: "consignaciones",
    titulo: "Consignaciones",
    href: "/consignaciones",
    tono: cs.some((c) => c.estado === "para_rendir") ? "rojo" : cs.some((c) => c.estado === "rendir_pronto") ? "ambar" : "ok",
    filas: cs.length
      ? [
          ...prox.map((c) => {
            const d = diasEntre(hoy, c.plazoMasProximo);
            return {
              texto: `${c.cliente} · rendir antes del ${ddmm(c.plazoMasProximo)}`,
              dato: `${d < 0 ? `vencido hace ${-d} d` : d === 0 ? "hoy" : `en ${d} d`} · ${fmtNumber(c.unidades)} u`,
              rojo: d < 0,
            };
          }),
          { texto: "Afuera en total", dato: `${fmtNumber(u)} u · ${fmtMoney(valor)} a costo` },
        ]
      : [],
    vacio: "No hay mercadería en consignación.",
  };
}

function avisoProveedores(p: Pendientes, hoy: string): Aviso {
  const semana = sumarDias(hoy, 7);
  const vencen = p.compras.filter((c) => c.vence <= semana).sort((a, b) => a.vence.localeCompare(b.vence));
  const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const cuando = (v: string) =>
    v < hoy ? `venció ${ddmm(v)}` : v === hoy ? "hoy" : `${DIAS[new Date(`${v}T12:00:00Z`).getUTCDay()]} ${v.slice(8, 10)}`;
  return {
    id: "proveedores",
    titulo: "Proveedores · vencen esta semana",
    href: "/tesoreria?vista=pagos",
    tono: vencen.some((c) => c.vence <= hoy) ? "rojo" : "ok",
    filas: vencen.slice(0, 3).map((c) => ({
      texto: `${c.nombre} · ${c.numero}`,
      dato: `${cuando(c.vence)} · ${fmtMoney(c.pendiente)}`,
      rojo: c.vence <= hoy,
    })),
    vacio: "Nada vence en los próximos 7 días.",
  };
}

function avisoBanco(b: Banco, hoy: string): Aviso {
  const viejo = !b.ultimoExtracto || diasEntre(b.ultimoExtracto, hoy) > 7;
  return {
    id: "banco",
    titulo: "Banco y conciliación",
    href: "/tesoreria?vista=banco",
    tono: b.cuentaId && viejo ? "ambar" : "ok",
    filas: b.cuentaId
      ? [
          {
            texto: "Conciliado hasta",
            dato: b.conciliadoHasta
              ? `${fmtDate(b.conciliadoHasta.fecha)} · saldo ${fmtMoney(b.conciliadoHasta.saldo)}`
              : "todavía sin punto de control",
          },
          { texto: "Sin cruzar", dato: `${fmtNumber(b.sinCruzarBanco)} del banco · ${fmtNumber(b.sinCruzarSistema)} del sistema` },
          {
            texto: "Último extracto importado",
            dato: b.ultimoExtracto
              ? b.ultimoExtracto === hoy
                ? "hoy"
                : b.ultimoExtracto === sumarDias(hoy, -1)
                  ? `ayer ${ddmm(b.ultimoExtracto)}`
                  : fmtDate(b.ultimoExtracto)
              : "nunca",
            rojo: viejo,
          },
        ]
      : [],
    vacio: "No hay cuenta bancaria configurada.",
  };
}

function avisoSeguimiento(ps: ProspectoVista[], diasFrio: number, hoy: string): Aviso {
  const activos = ps.filter((p) => esActivo(p.etapa));
  const frios = activos.filter((p) => p.frio).length;
  const semana = sumarDias(hoy, 7);
  const acciones = activos.flatMap((p) => p.acciones.filter((a) => !a.hecha && a.fecha <= semana));
  const vencidas = acciones.filter((a) => a.fecha < hoy).length;
  const u = activos.reduce((a, p) => a + p.muestrasU, 0);
  const costo = activos.reduce((a, p) => a + p.muestrasCosto, 0);
  return {
    id: "seguimiento",
    titulo: "Seguimiento comercial",
    href: "/seguimiento",
    tono: frios || vencidas ? "ambar" : "ok",
    filas: [
      {
        texto: "Prospectos activos",
        dato: `${activos.length}${frios ? ` · ${frios} ${frios === 1 ? "frío" : "fríos"} (sin contacto +${diasFrio} d)` : ""}`,
      },
      { texto: "Acciones esta semana", dato: `${acciones.length}${vencidas ? ` · ${vencidas} vencidas` : ""}`, rojo: vencidas > 0 },
      { texto: "Muestras en la calle", dato: `${fmtNumber(u)} u · ${fmtMoney(costo)} a costo` },
    ],
    vacio: "",
  };
}

/* ── Números del mes ── */

async function numerosDelMes(p: Pendientes, hoy: string): Promise<{ numeros: Numero[]; mes: string }> {
  const desdeMes = `${hoy.slice(0, 7)}-01`;
  const desdeAnterior = sumarDias(desdeMes, -1).slice(0, 8) + "01";
  const [cuentas, ventas, [pendMes]] = await Promise.all([
    db
      .select({
        nombre: cuentasTesoreria.nombre,
        tipo: cuentasTesoreria.tipo,
        saldo: sql<string>`coalesce((select sum(${asientoLineas.debe} - ${asientoLineas.haber}) from ${asientoLineas} where ${asientoLineas.cuentaId} = ${cuentasTesoreria.cuentaContableId}), 0)`,
      })
      .from(cuentasTesoreria)
      .where(and(eq(cuentasTesoreria.activa, true), inArray(cuentasTesoreria.tipo, ["CAJA", "BANCO", "MP"]))),
    // Ventas con comprobante (D-87: las pendientes de facturar no entran).
    db.execute<{ mes: string; unidades: string; ingresos: string; costo: string }>(sql`
      select to_char(m.fecha, 'YYYY-MM') as mes,
        coalesce(sum(abs(mi.cantidad)), 0)::text as unidades,
        coalesce(sum(mi.ingreso_neto), 0)::text as ingresos,
        coalesce(sum(mi.costo), 0)::text as costo
      from movimiento_items mi
      join movimientos m on m.id = mi.movimiento_id
      where m.tipo in ('venta', 'venta_consignacion')
        and m.estado not in ('anulado', 'con_nc_total')
        and coalesce(m.estado_facturacion, '') <> 'pendiente'
        and m.fecha >= ${desdeAnterior} and m.fecha <= ${hoy}
      group by 1`),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(movimientos)
      .where(
        and(
          eq(movimientos.estadoFacturacion, "pendiente"),
          eq(movimientos.estado, "vigente"),
          gte(movimientos.fecha, desdeMes),
        ),
      ),
  ]);
  const mesActual = ventas.find((v) => v.mes === hoy.slice(0, 7));
  const mesAnterior = ventas.find((v) => v.mes === desdeAnterior.slice(0, 7));
  const ing = Number(mesActual?.ingresos ?? 0);
  const cmv = Number(mesActual?.costo ?? 0);
  const ingAnt = Number(mesAnterior?.ingresos ?? 0);
  const variacion = ingAnt > 0 ? Math.round(((ing - ingAnt) / ingAnt) * 100) : null;
  const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const nombreMes = (iso: string) => MESES[Number(iso.slice(5, 7)) - 1];

  const disponible = cuentas.reduce((a, c) => a + Number(c.saldo), 0);
  const porCobrar = p.ventas.reduce((a, v) => a + v.pendiente, 0);
  const vencidoCobrar = p.ventas.filter((v) => v.vence < hoy).reduce((a, v) => a + v.pendiente, 0);
  const porPagar = p.compras.reduce((a, c) => a + c.pendiente, 0);
  const venceHoyPagar = p.compras.filter((c) => c.vence <= hoy).reduce((a, c) => a + c.pendiente, 0);
  const abrev: Record<string, string> = { CAJA: "Caja", BANCO: "Banco", MP: "MP" };

  return {
    mes: `${nombreMes(hoy)} ${hoy.slice(0, 4)}`,
    numeros: [
      {
        id: "disponible",
        titulo: "Disponible",
        valor: disponible,
        href: "/tesoreria",
        detalle: [
          {
            texto:
              cuentas.map((c) => `${abrev[c.tipo] ?? c.nombre} ${fmtNumber(Math.round(Number(c.saldo)))}`).join(" · ") ||
              "sin cuentas",
          },
        ],
      },
      {
        id: "cobrar",
        titulo: "Por cobrar",
        valor: porCobrar,
        href: "/tesoreria?vista=cobranzas",
        detalle: [
          { texto: `${plural(p.ventas.length, "comprobante")}` },
          ...(vencidoCobrar > 0 ? [{ texto: `${fmtMoney(vencidoCobrar)} vencido`, tono: "rojo" as const }] : []),
        ],
      },
      {
        id: "pagar",
        titulo: "Por pagar",
        valor: porPagar,
        href: "/tesoreria?vista=pagos",
        detalle: [
          { texto: `${plural(p.compras.length, "comprobante")}` },
          ...(venceHoyPagar > 0 ? [{ texto: `${fmtMoney(venceHoyPagar)} vence hoy o venció`, tono: "rojo" as const }] : []),
        ],
      },
      {
        id: "ventas",
        titulo: "Ventas del mes",
        valor: ing,
        href: "/reportes",
        detalle: [
          { texto: `${fmtNumber(Number(mesActual?.unidades ?? 0))} u` },
          ...(variacion !== null
            ? [
                {
                  texto: `${variacion >= 0 ? "▲" : "▼"} ${Math.abs(variacion)} % vs ${nombreMes(desdeAnterior)}`,
                  tono: variacion >= 0 ? ("verde" as const) : ("rojo" as const),
                },
              ]
            : []),
          ...((pendMes?.n ?? 0) > 0
            ? [{ texto: `${plural(pendMes.n, "venta")} sin facturar no ${pendMes.n === 1 ? "incluida" : "incluidas"}` }]
            : []),
        ],
      },
      {
        id: "bruto",
        titulo: "Resultado bruto",
        valor: ing - cmv,
        href: "/finanzas/resultados",
        detalle: [
          { texto: `ventas − costo · ${nombreMes(hoy)}` },
          ...(ing > 0
            ? [{ texto: `margen ${Math.round(((ing - cmv) / ing) * 100)} %`, tono: "verde" as const }]
            : []),
        ],
      },
    ],
  };
}

/* ── Todo junto ── */

export async function datosInicio(usuarioId: string) {
  const hoy = hoyStock();
  const [perfilesActivos, consig, seg, prods, pend, banco, vistos] = await Promise.all([
    db.select({ id: perfiles.id, nombre: perfiles.nombre }).from(perfiles).where(eq(perfiles.activo, true)),
    consignacionesPorCliente(),
    seguimiento(),
    listStockProductos(),
    pendientes(),
    estadoBanco(),
    db
      .select({ tipo: inicioVistos.tipoLinea, clave: inicioVistos.clave, firma: inicioVistos.firma })
      .from(inicioVistos)
      .where(and(eq(inicioVistos.usuarioId, usuarioId), eq(inicioVistos.fecha, hoy))),
  ]);

  const [fact, cons, tn, stock, cli, minimos, numeros] = await Promise.all([
    lineasFacturacion(perfilesActivos, hoy),
    lineasConsignaciones(perfilesActivos, consig.clientes, hoy),
    lineasTiendanube(perfilesActivos),
    lineasStock(perfilesActivos, prods, hoy),
    lineasClientes(perfilesActivos, hoy),
    avisoMinimos(prods),
    numerosDelMes(pend, hoy),
  ]);

  const visto = new Set(vistos.map((v) => `${v.tipo}|${v.clave}|${v.firma}`));
  const lineas = ordenarLineas([
    ...fact,
    ...cons,
    ...tn,
    ...lineasSeguimiento(seg.prospectos, hoy),
    ...stock,
    ...lineasPagos(perfilesActivos, pend, hoy),
    ...lineasBanco(perfilesActivos, banco, hoy),
    ...cli,
  ]).map((l) => ({ ...l, visto: visto.has(`${l.tipo}|${l.clave}|${firmaLinea(l)}`) }));

  return {
    hoy,
    lineas,
    avisos: [
      avisoLotes(prods),
      minimos,
      avisoConsignaciones(consig.clientes, hoy),
      avisoProveedores(pend, hoy),
      avisoBanco(banco, hoy),
      avisoSeguimiento(seg.prospectos, seg.diasFrio, hoy),
    ],
    numeros: numeros.numeros,
    mes: numeros.mes,
  };
}

export type DatosInicio = Awaited<ReturnType<typeof datosInicio>>;
