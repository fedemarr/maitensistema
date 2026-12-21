import {
  tipoDeItem,
  validarItemsEnvio,
  validarTotalTienda,
  desgloseIngresos,
  ingresosNota,
} from "../envio";
import { reasentarVenta } from "@/features/afip/lib/estado";
import { tomarFefo, bloquearStock } from "@/features/stock/fefo";
import "server-only";
import { importesNc } from "../calculos";
import { and, eq, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  facturas,
  clientes,
  productos,
  movimientos,
  movimientoItems,
  movimientoItemLotes,
  stockLotes,
  borradoresFactura,
  ccMovimientos,
  consignaciones,
} from "@/db/schema";

import { emitirInput, type ItemFactura } from "../schema";
import { importesComprobante, completarPrecio } from "@/features/afip/importes";
import { cuitValido, domicilioFiscal } from "@/features/clientes/schema";
import {
  feCompUltimoAutorizado,
  feCaeSolicitar,
  feCompConsultar,
} from "@/features/afip/lib/wsfe";

import { puntoVentaSistema } from "@/features/afip/lib/estado";
import {
  asiento,
  bloquear,
  actualizarCobros,
  crearDocumento,
} from "@/features/tesoreria/lib/ledger";
import { dinero, sumarDias } from "@/features/tesoreria/schema";

export async function emitirComo(
  d: ReturnType<typeof emitirInput.parse>,
  actorId: string,
  wsfe = {
    ultimo: feCompUltimoAutorizado,
    solicitar: feCaeSolicitar,
    consultar: feCompConsultar,
  },
  journal: {
    buscar: (id: string) => Promise<{ datos: string } | undefined>;
    guardar: (id: string, datos: string) => Promise<void>;
  } = {
    buscar: async (id: string) =>
      db.query.borradoresFactura.findFirst({
        where: eq(borradoresFactura.id, id),
      }),
    guardar: async (id: string, datos: string) => {
      await db
        .insert(borradoresFactura)
        .values({ id, datos, creadoPor: actorId })
        .onConflictDoUpdate({ target: borradoresFactura.id, set: { datos } });
    },
  },
) {
  d = emitirInput.parse(d);
  if (d.tipo !== "factura" && !d.motivo.trim())
    throw new Error("Indicá el motivo de la nota.");
  const u = { id: actorId };
  const id = await db.transaction(
    async (tx) => {
      await bloquearStock(tx);
      await bloquear(tx);
      const repetida = await tx.query.facturas.findFirst({
        where: eq(facturas.solicitudId, d.solicitudId),
      });
      if (repetida) return repetida.id;
      const c = await tx.query.clientes.findFirst({
        where: eq(clientes.id, d.clienteId),
      });
      if (!c || (!c.activo && d.tipo === "factura"))
        throw new Error("Elegí un cliente activo.");
      const original = d.facturaRefId
        ? await tx.query.facturas.findFirst({
            where: eq(facturas.id, d.facturaRefId),
          })
        : null;
      const esA =
          d.tipo === "nc" && original
            ? original.tipoComprobante === "A"
            : c.condicionIva === "responsable_inscripto",
        doc = (c.docNumero ?? "").replace(/\D/g, "");
      if (esA && (!cuitValido(doc) || !domicilioFiscal(c)))
        throw new Error(
          "La Factura A requiere CUIT válido y domicilio fiscal.",
        );
      const tipo =
          (d.tipo === "nc" ? "NC" : d.tipo === "nd" ? "ND" : "") +
          (esA ? "A" : "B"),
        cbte = (
          { A: 1, B: 6, NCA: 3, NCB: 8, NDA: 2, NDB: 7 } as Record<
            string,
            number
          >
        )[tipo],
        pv = puntoVentaSistema();
      if (d.tipo === "nc" && !original)
        throw new Error("Elegí la factura a corregir.");
      if (
        original &&
        (!original.cae ||
          !["A", "B"].includes(original.tipoComprobante) ||
          (original.clienteId !== c.id &&
            !(
              original.movimientoId &&
              (await tx.query.movimientos.findFirst({
                where: and(
                  eq(movimientos.id, original.movimientoId),
                  eq(movimientos.clienteId, c.id),
                ),
              }))
            )))
      )
        throw new Error("La factura asociada no es válida para este cliente.");
      if (d.tipo === "nc" && original?.tipoComprobante !== (esA ? "A" : "B"))
        throw new Error(
          "La letra de la NC debe coincidir con la factura original. Revisá la condición fiscal del cliente.",
        );
      validarItemsEnvio(d.items);
      let items: ItemFactura[] = d.items.map((i) => ({
        tipoItem: tipoDeItem(i),
        ...i,
        ...completarPrecio(i),
      }));
      let movId: string | null = d.movimientoId;
      if (d.tipo === "factura" && movId) {
        const mov = await tx.query.movimientos.findFirst({
          where: eq(movimientos.id, movId),
        });
        if (
          !mov ||
          mov.clienteId !== c.id ||
          mov.estadoFacturacion !== "pendiente" ||
          mov.estado !== "vigente"
        )
          throw new Error(
            "La venta elegida no está pendiente de facturar para este cliente.",
          );
        if (
          await tx.query.facturas.findFirst({
            where: and(
              eq(facturas.movimientoId, movId),
              sql`${facturas.tipoComprobante} in ('A','B','C')`,
            ),
          })
        )
          throw new Error("La venta ya tiene una factura.");
        const mi = await tx
          .select()
          .from(movimientoItems)
          .where(eq(movimientoItems.movimientoId, movId));
        const prods = await tx.select().from(productos);
        items = mi.map((i) => ({
          tipoItem: "PRODUCTO",
          productoId: i.productoId,
          descripcion:
            prods.find((p) => p.id === i.productoId)?.nombre ?? "Producto",
          cantidad: i.cantidad,
          precioNeto: Number(i.precioNeto),
          precioBruto: Number(i.precioBruto),
          ancla: i.precioAncla as "neto" | "bruto",
        }));
        items.push(
          ...d.items
            .filter((i) => !i.productoId)
            .map((i) => ({
              ...i,
              tipoItem: tipoDeItem(i),
              ...completarPrecio(i),
            })),
        );
      }
      validarItemsEnvio(items);
      if (d.tipo !== "factura") movId = original?.movimientoId ?? null;
      let imp = importesComprobante(tipo, items);
      let originales: ItemFactura[] = [];
      const ncs = original
        ? await tx
            .select()
            .from(facturas)
            .where(
              and(
                eq(facturas.comprobanteAsociadoId, original.id),
                sql`${facturas.tipoComprobante} like 'NC%'`,
              ),
            )
        : [];
      if (d.tipo === "nc" && original) {
        originales = original.itemsJson ? JSON.parse(original.itemsJson) : [];
        if (!originales.length && original.movimientoId) {
          const it = await tx
            .select()
            .from(movimientoItems)
            .where(eq(movimientoItems.movimientoId, original.movimientoId));
          const pr = await tx.select().from(productos);
          originales = it.map((i) => ({
            productoId: i.productoId,
            sku: pr.find((p) => p.id === i.productoId)?.sku ?? "",
            descripcion:
              pr.find((p) => p.id === i.productoId)?.nombre ?? "Producto",
            cantidad: i.cantidad,
            precioNeto: Number(i.precioNeto),
            precioBruto: Number(i.precioBruto),
            ancla: i.precioAncla as "neto" | "bruto",
          }));
        }
        const saldo = dinero(
          Number(original.importeTotal) -
            ncs.reduce((a, n) => a + Number(n.importeTotal), 0),
        );
        if (saldo <= 0)
          throw new Error("La factura ya fue acreditada totalmente.");
        if (d.alcance === "items")
          for (const i of items) {
            const o = originales.find((o) =>
              i.productoId
                ? o.productoId === i.productoId
                : tipoDeItem(i) === "ENVIO"
                  ? tipoDeItem(o) === "ENVIO"
                  : o.descripcion === i.descripcion,
            );
            const notado = ncs
              .flatMap((n) =>
                n.itemsJson ? (JSON.parse(n.itemsJson) as ItemFactura[]) : [],
              )
              .filter((n) =>
                i.productoId
                  ? n.productoId === i.productoId
                  : tipoDeItem(i) === "ENVIO"
                    ? tipoDeItem(n) === "ENVIO"
                    : n.descripcion === i.descripcion,
              )
              .reduce((a, n) => a + n.cantidad, 0);
            if (!o || i.cantidad > o.cantidad - notado + 0.001)
              throw new Error(
                "La cantidad a acreditar supera lo facturado pendiente de NC.",
              );
            Object.assign(i, {
              precioNeto: o.precioNeto,
              precioBruto: o.precioBruto,
              ancla: o.ancla,
            });
          }
        if (d.alcance === "total") {
          items = originales
            .map((o) => {
              const acreditado = ncs
                .flatMap((n) =>
                  n.itemsJson ? (JSON.parse(n.itemsJson) as ItemFactura[]) : [],
                )
                .filter((n) =>
                  o.productoId
                    ? n.productoId === o.productoId
                    : tipoDeItem(o) === "ENVIO"
                      ? tipoDeItem(n) === "ENVIO"
                      : n.descripcion === o.descripcion,
                )
                .reduce((a, n) => a + n.cantidad, 0);
              return { ...o, cantidad: Math.max(0, o.cantidad - acreditado) };
            })
            .filter((o) => o.cantidad > 0);
          const neto = dinero(
            Number(original.importeNeto) -
              ncs.reduce((a, n) => a + Number(n.importeNeto), 0),
          );
          imp = { neto, iva: dinero(saldo - neto), total: saldo };
        } else imp = importesComprobante(tipo, items);
        if (imp.total > saldo + 0.001)
          throw new Error("La NC supera el saldo acreditable de la factura.");
        if (d.alcance === "importe" && d.vuelveStock)
          throw new Error("Una NC por importe no devuelve stock.");
      }
      if (d.tipo === "nd" && items.some((i) => i.productoId))
        throw new Error("La nota de débito solo admite conceptos libres.");
      if (d.tipo === "nc" && original)
        imp = importesNc(tipo, d.alcance, items, original, ncs);
      const detalleIngreso =
        d.tipo === "nc" && original
          ? ingresosNota(
              original.ingresosJson
                ? JSON.parse(original.ingresosJson)
                : desgloseIngresos(originales, Number(original.importeNeto)),
              ncs.map((n) =>
                n.ingresosJson
                  ? JSON.parse(n.ingresosJson)
                  : desgloseIngresos(
                      n.itemsJson ? JSON.parse(n.itemsJson) : [],
                      Number(n.importeNeto),
                    ),
              ),
              imp.neto,
              d.alcance,
              items,
            )
          : desgloseIngresos(items, imp.neto);
      const envio = items.find((i) => tipoDeItem(i) === "ENVIO");
      if (d.tipo === "factura" && movId) {
        const m = await tx.query.movimientos.findFirst({
          where: eq(movimientos.id, movId),
        });
        if (m?.origen === "tiendanube" && m.tiendanubeTotal === null)
          throw Error(
            "Reprocesá el pedido de Tienda Nube para verificar su total antes de facturar.",
          );
        validarTotalTienda(imp.total, m?.tiendanubeTotal);
      }
      // Reservar stock dentro de la misma transacción que autoriza y registra la venta.
      let costo = 0;
      if (
        d.tipo === "factura" &&
        !movId &&
        items.some((i) => i.productoId || tipoDeItem(i) === "ENVIO")
      ) {
        const [m] = await tx
          .insert(movimientos)
          .values({
            fecha: d.fecha,
            tipo: "venta",
            clienteId: c.id,
            medioPago: d.condicionVenta === "Contado" ? "efectivo" : "credito",
            estadoFacturacion: "sistema",
            creadoPor: u.id,
            observaciones: d.observaciones,
            origen: "facturacion",
            estadoCobro:
              d.condicionVenta === "Contado" ? "cobrada" : "pendiente",
          })
          .returning();
        movId = m.id;
        for (const it of items.filter((i) => i.productoId)) {
          if (!Number.isInteger(it.cantidad))
            throw new Error("Las cantidades de producto deben ser enteras.");
          const prod = await tx.query.productos.findFirst({
            where: eq(productos.id, it.productoId!),
          });
          if (!prod || !prod.activo || prod.esInsumo)
            throw new Error("Producto inválido.");
          (it as ItemFactura & { sku?: string }).sku = prod.sku;
          const { tomas } = await tomarFefo(tx, prod.id, it.cantidad);
          const lot = tomas.map((t) => ({
            loteId: t.loteId,
            unidades: t.cantidad,
          }));
          let queda = it.cantidad;
          const csto = dinero(it.cantidad * Number(prod.ppp));
          costo = dinero(costo + csto);
          const [mi] = await tx
            .insert(movimientoItems)
            .values({
              movimientoId: m.id,
              productoId: prod.id,
              cantidad: it.cantidad,
              precioNeto: String(it.precioNeto),
              precioBruto: String(it.precioBruto),
              precioAncla: it.ancla,
              ingresoNeto: String(dinero(it.cantidad * it.precioNeto)),
              costo: String(csto),
            })
            .returning();
          for (const l of lot) {
            const n = Math.min(queda, l.unidades);
            if (n <= 0) continue;
            await tx
              .update(stockLotes)
              .set({
                unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito}-${n}`,
              })
              .where(
                and(
                  eq(stockLotes.productoId, prod.id),
                  eq(stockLotes.loteId, l.loteId),
                ),
              );
            await tx
              .insert(movimientoItemLotes)
              .values({ itemId: mi.id, loteId: l.loteId, cantidad: n });
            queda -= n;
          }
          if (queda > 0)
            throw new Error(`Stock insuficiente de ${prod.nombre}.`);
        }
      }
      const borrador = await journal.buscar(d.solicitudId);
      const previo = borrador
        ? (JSON.parse(borrador.datos) as {
            intento?: {
              numero: number;
              cbte: number;
              total: number;
              doc: string;
            };
          })
        : null;
      if (
        previo?.intento &&
        (previo.intento.cbte !== cbte ||
          previo.intento.total !== imp.total ||
          previo.intento.doc !== doc)
      )
        throw new Error(
          "La emisión pendiente cambió. Recuperá el comprobante con los datos originales.",
        );
      if (previo?.intento) {
        const originalIntento = JSON.parse(borrador!.datos);
        delete originalIntento.intento;
        if (JSON.stringify(originalIntento) !== JSON.stringify(d))
          throw new Error(
            "Recuperá la emisión con sus datos originales, sin cambios.",
          );
      }
      const numero =
        previo?.intento?.numero ?? (await wsfe.ultimo(pv, cbte)) + 1;
      // Persistir el intento antes de pedir CAE: permite recuperar una respuesta perdida.
      await journal.guardar(
        d.solicitudId,
        JSON.stringify({
          ...d,
          intento: { numero, cbte, total: imp.total, doc },
        }),
      );
      const recuperado = previo?.intento
        ? await wsfe.consultar(pv, cbte, numero)
        : null;
      if (
        recuperado &&
        (recuperado.docNro !== (doc || "0") ||
          Math.abs(recuperado.total - imp.total) > 0.005)
      )
        throw new Error(
          "El número consultado pertenece a otro comprobante. Requiere revisión.",
        );
      const result = recuperado
        ? {
            ok: true,
            numero,
            cae: recuperado.cae,
            caeVencimiento: recuperado.caeVencimiento,
          }
        : await wsfe.solicitar(pv, cbte, numero, d.fecha, {
            docTipo: c.docTipo === "cuit" ? 80 : c.docTipo === "dni" ? 96 : 99,
            docNro: doc || "0",
            condicionIvaReceptorId: esA
              ? 1
              : c.condicionIva === "monotributo"
                ? 6
                : c.condicionIva === "exento"
                  ? 4
                  : 5,
            importeNeto: imp.neto,
            importeIva: imp.iva,
            importeTotal: imp.total,
            ...(original
              ? {
                  cbteAsoc: {
                    tipo: original.codigoComprobante,
                    ptoVta: original.puntoVenta,
                    nro: original.numero,
                  },
                }
              : {}),
          });
      if (!result.ok)
        throw new Error(
          "motivo" in result
            ? String(result.motivo)
            : "ARCA rechazó el comprobante.",
        );
      const snapshot = JSON.stringify({
        nombre: c.razonSocial,
        doc,
        condicionIva: c.condicionIva,
        domicilio: domicilioFiscal(c),
      });
      const [f] = await tx
        .insert(facturas)
        .values({
          solicitudId: d.solicitudId,
          clienteId: c.id,
          clienteSnapshot: snapshot,
          movimientoId: movId,
          itemsJson: JSON.stringify(items),
          ingresosJson: JSON.stringify(detalleIngreso),
          observaciones: d.observaciones,
          puntoVenta: pv,
          tipoComprobante: tipo,
          codigoComprobante: cbte,
          numero,
          cae: result.cae,
          caeVencimiento: result.caeVencimiento,
          fechaEmision: d.fecha,
          docTipo: c.docTipo === "cuit" ? 80 : c.docTipo === "dni" ? 96 : 99,
          docNro: doc || "0",
          importeNeto: String(imp.neto),
          importeIva: String(imp.iva),
          importeTotal: String(imp.total),
          comprobanteAsociadoId: original?.id,
          motivo: d.motivo,
          condicionVenta: d.condicionVenta,
          emitidoPor: u.id,
          vence: sumarDias(d.fecha, c.plazoDias ?? 0),
        })
        .returning();
      let stockDevuelto = 0;
      if (d.tipo === "nc" && d.vuelveStock && movId) {
        const mis = await tx
          .select()
          .from(movimientoItems)
          .where(eq(movimientoItems.movimientoId, movId));
        for (const it of items.filter((i) => i.productoId)) {
          const mi = mis.find((m) => m.productoId === it.productoId);
          if (!mi) continue;
          const devuelto = await tx
            .select({ n: sql<string>`coalesce(sum(cantidad),0)` })
            .from(movimientoItems)
            .innerJoin(
              movimientos,
              eq(movimientos.id, movimientoItems.movimientoId),
            )
            .where(
              and(
                eq(movimientoItems.productoId, it.productoId!),
                sql`${movimientos.origenExterno} like ${`devolucion:${original!.id}:%`}`,
              ),
            );
          const cantidad = Math.min(
            it.cantidad,
            mi.cantidad - Number(devuelto[0]?.n ?? 0),
          );
          if (cantidad <= 0) continue;
          const [devolucion] = await tx
            .insert(movimientos)
            .values({
              tipo: "ajuste",
              fecha: d.fecha,
              clienteId: null,
              origen: "nota_credito",
              origenExterno: `devolucion:${original!.id}:${f.id}:${it.productoId}`,
              observaciones: `Devolución NC ${tipo} ${numero} · factura ${original!.id}`,
              creadoPor: u.id,
            })
            .returning();
          const [entrada] = await tx
            .insert(movimientoItems)
            .values({
              movimientoId: devolucion.id,
              productoId: it.productoId!,
              cantidad,
              costo: String(
                dinero((Number(mi.costo) * cantidad) / mi.cantidad),
              ),
            })
            .returning();
          const tomas = await tx
            .select()
            .from(movimientoItemLotes)
            .where(eq(movimientoItemLotes.itemId, mi.id));
          const retornos = await tx
            .select({
              loteId: movimientoItemLotes.loteId,
              n: sql<string>`sum(${movimientoItemLotes.cantidad})`,
            })
            .from(movimientoItemLotes)
            .innerJoin(
              movimientoItems,
              eq(movimientoItems.id, movimientoItemLotes.itemId),
            )
            .innerJoin(
              movimientos,
              eq(movimientos.id, movimientoItems.movimientoId),
            )
            .where(
              and(
                eq(movimientoItems.productoId, it.productoId!),
                sql`${movimientos.origenExterno} like ${"devolucion:" + original!.id + ":%"}`,
              ),
            )
            .groupBy(movimientoItemLotes.loteId);
          let resta = cantidad;
          for (const l of tomas) {
            const n = Math.min(
              resta,
              l.cantidad -
                Number(retornos.find((r) => r.loteId === l.loteId)?.n ?? 0),
            );
            if (n <= 0) continue;
            await tx
              .insert(stockLotes)
              .values({
                productoId: it.productoId!,
                loteId: l.loteId,
                unidadesEnDeposito: n,
              })
              .onConflictDoUpdate({
                target: [stockLotes.productoId, stockLotes.loteId],
                set: {
                  unidadesEnDeposito: sql`${stockLotes.unidadesEnDeposito}+${n}`,
                },
              });
            await tx
              .insert(movimientoItemLotes)
              .values({ itemId: entrada.id, loteId: l.loteId, cantidad: n });
            resta -= n;
          }
          if (resta > 0)
            throw new Error(
              "No se pudo asignar la devolución a sus lotes originales.",
            );
          if (mi.consignacionId)
            await tx
              .update(consignaciones)
              .set({
                vendidas: sql`${consignaciones.vendidas}-${cantidad}`,
                devueltas: sql`${consignaciones.devueltas}+${cantidad}`,
              })
              .where(eq(consignaciones.id, mi.consignacionId));
          stockDevuelto += (Number(mi.costo) * cantidad) / mi.cantidad;
        }
      }
      // Vinculadas: el asiento de la venta nace ahora, con el comprobante (v1.12 §4,
      // D-87) — reasentarVenta, más abajo, con los importes de esta factura.
      const vinculada = d.tipo === "factura" && d.movimientoId;
      let asientoId: string | null = null;
      if (!vinculada) {
        const nc = d.tipo === "nc";
        const lineas = [
          {
            codigo: "1.1.4",
            debe: nc ? 0 : imp.total,
            haber: nc ? imp.total : 0,
          },
          ...[
            { codigo: "4.1.1", importe: detalleIngreso.productos },
            { codigo: "4.1.3", importe: detalleIngreso.envio },
            { codigo: "4.1.2", importe: detalleIngreso.libre },
          ].map((l) => ({
            codigo: l.codigo,
            debe: nc ? l.importe : 0,
            haber: nc ? 0 : l.importe,
          })),
          { codigo: "2.1.2", debe: nc ? imp.iva : 0, haber: nc ? 0 : imp.iva },
        ];
        if (costo)
          lineas.push(
            { codigo: "5.1.1", debe: costo, haber: 0 },
            { codigo: "1.1.3", debe: 0, haber: costo },
          );
        if (stockDevuelto)
          lineas.push(
            { codigo: "1.1.3", debe: dinero(stockDevuelto), haber: 0 },
            { codigo: "5.1.1", debe: 0, haber: dinero(stockDevuelto) },
          );
        asientoId = await asiento(
          tx,
          d.fecha,
          `${tipo} ${String(pv).padStart(5, "0")}-${String(numero).padStart(8, "0")} · ${c.razonSocial}`,
          u.id,
          lineas,
        );
        await tx.insert(ccMovimientos).values({
          entidadTipo: "cliente",
          entidadId: c.id,
          fecha: d.fecha,
          concepto: `${tipo} ${numero}`,
          debe: nc ? "0" : String(imp.total),
          haber: nc ? String(imp.total) : "0",
          origen: "ajuste",
          creadoPor: u.id,
        });
      }
      if (movId && d.tipo === "factura")
        await tx
          .update(movimientos)
          .set({
            envioCobradoBruto: String(envio?.precioBruto ?? 0),
            envioCobradoNeto: String(envio?.precioNeto ?? 0),
            envioDescripcion:
              envio?.descripcion.replace(/^Envío\s*[–-]?\s*/, "") ?? null,
            envioOrigen: d.movimientoId
              ? ((
                  await tx.query.movimientos.findFirst({
                    where: eq(movimientos.id, movId),
                  })
                )?.envioOrigen ?? "MANUAL")
              : "MANUAL",
            estadoFacturacion: "sistema",
            clienteSnapshot: snapshot,
            facturacionPor: u.id,
            facturacionEn: new Date(),
          })
          .where(eq(movimientos.id, movId));
      if (vinculada && movId) asientoId=await reasentarVenta(tx, movId, u.id);
      if (
        d.tipo === "nc" &&
        original &&
        dinero(
          ncs.reduce((a, n) => a + Number(n.importeTotal), 0) + imp.total,
        ) >=
          Number(original.importeTotal) - 0.001 &&
        movId
      )
        await tx
          .update(movimientos)
          .set({ estado: "con_nc_total" })
          .where(eq(movimientos.id, movId));
      if (asientoId)
        await tx
          .update(facturas)
          .set({ asientoId })
          .where(eq(facturas.id, f.id));
      if (d.tipo !== "nc" && d.condicionVenta === "Contado" && !vinculada) {
        const caja = await tx.query.cuentasTesoreria.findFirst({
          where: eq(
            (await import("@/db/schema")).cuentasTesoreria.tipo,
            "CAJA",
          ),
        });
        if (caja)
          await crearDocumento(
            tx,
            {
              tipo: "recibo",
              terceroId: c.id,
              fecha: d.fecha,
              descripcion: `Cobro contado ${tipo} ${numero}`,
              imputaciones: [
                { id: f.id, clase: "factura", importe: imp.total },
              ],
              medios: [{ cuentaId: caja.id, importe: imp.total }],
              diferenciaTipo: "abierta",
              creditoUsado: 0,
              comisionIva: false,
              confirmarSaldo: true,
            },
            u.id,
          );
      }
      await actualizarCobros(tx);
      return f.id;
    },
    { isolationLevel: "read committed" },
  );
  return id;
}
