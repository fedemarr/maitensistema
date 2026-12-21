import { desgloseIngresos, itemEnvio } from "@/features/facturacion/envio";
import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import {
  asientoLineas,
  asientos,
  bajasInsumo,
  ccMovimientos,
  clientes,
  comprasInsumo,
  facturas,
  movimientoItems,
  movimientos,
  ordenesProduccion,
  planCuentas,
  productos,
} from "@/db/schema";
import {
  importesComprobante,
  renglonNeto,
  type PrecioAncla,
} from "@/features/afip/importes";
import { tipoFacturaEsperado } from "@/features/afip/schema";
import {
  reglaDe,
  TIPO_LABEL,
  type TipoManual,
} from "@/features/movimientos/schema";
import { CUENTAS, redondear } from "../schema";

/** Tipo de la transacción de Drizzle (el mismo que recibe `db.transaction`). */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type LineaSpec = {
  codigo: string;
  debe: number;
  haber: number;
  concepto?: string;
};

/** Cuenta de caja/banco según el medio de pago. `credito` → null (lo resuelve el llamador). */
function cuentaMedioPago(medioPago: string | null | undefined): string | null {
  switch (medioPago) {
    case "efectivo":
      return CUENTAS.caja;
    case "transferencia":
    case "mercado_pago":
    case "tienda_nube":
      return CUENTAS.banco;
    default:
      return null; // credito o sin especificar
  }
}

function monto(n: number): string {
  return redondear(n).toFixed(2);
}

/**
 * Inserta un asiento balanceado. Resuelve los códigos de cuenta, valida que
 * debe == haber y que no haya líneas en cero. Lanza (rollback) si algo falla.
 */
export async function insertarAsiento(
  tx: Tx,
  args: {
    fecha: string;
    descripcion: string;
    origen: string;
    creadorId: string | null;
    ref?: Partial<{
      movimientoId: string;
      compraId: string;
      ordenId: string;
      ccMovimientoId: string;
      bajaId: string;
    }>;
    lineas: LineaSpec[];
  },
): Promise<string | null> {
  const lineas = args.lineas.filter(
    (l) => redondear(l.debe) !== 0 || redondear(l.haber) !== 0,
  );
  if (lineas.length === 0) return null;

  const totalDebe = lineas.reduce((a, l) => a + redondear(l.debe), 0);
  const totalHaber = lineas.reduce((a, l) => a + redondear(l.haber), 0);
  if (Math.abs(totalDebe - totalHaber) > 0.005) {
    throw new Error(
      `Asiento desbalanceado (${args.descripcion}): debe ${totalDebe} vs haber ${totalHaber}.`,
    );
  }

  const codigos = [...new Set(lineas.map((l) => l.codigo))];
  const cuentas = await tx
    .select({ id: planCuentas.id, codigo: planCuentas.codigo })
    .from(planCuentas);
  const idPorCodigo = new Map(cuentas.map((c) => [c.codigo, c.id]));
  for (const c of codigos) {
    if (!idPorCodigo.has(c)) {
      throw new Error(`Falta la cuenta contable "${c}" en el plan de cuentas.`);
    }
  }

  const [asiento] = await tx
    .insert(asientos)
    .values({
      fecha: args.fecha,
      descripcion: args.descripcion,
      origen: args.origen,
      creadoPor: args.creadorId,
      movimientoId: args.ref?.movimientoId ?? null,
      compraId: args.ref?.compraId ?? null,
      ordenId: args.ref?.ordenId ?? null,
      ccMovimientoId: args.ref?.ccMovimientoId ?? null,
      bajaId: args.ref?.bajaId ?? null,
    })
    .returning({ id: asientos.id });

  await tx.insert(asientoLineas).values(
    lineas.map((l) => ({
      asientoId: asiento.id,
      cuentaId: idPorCodigo.get(l.codigo)!,
      debe: monto(l.debe),
      haber: monto(l.haber),
      concepto: l.concepto ?? null,
    })),
  );

  return asiento.id;
}

/**
 * Asiento de un movimiento de stock ya insertado con sus ítems.
 * `produccion` no genera asiento acá (lo hace `generarAsientoProduccion`).
 */
export async function generarAsientoMovimiento(
  tx: Tx,
  movimientoId: string,
  creadorId: string | null,
): Promise<string | null> {
  const mov = await tx.query.movimientos.findFirst({
    where: eq(movimientos.id, movimientoId),
    columns: {
      envioCobradoBruto: true,
      envioDescripcion: true,
      tipo: true,
      fecha: true,
      medioPago: true,
      estadoFacturacion: true,
      clienteId: true,
    },
  });
  if (!mov) throw new Error("No encontré el movimiento.");
  if (mov.tipo === "produccion") return null;

  const tipo = mov.tipo as TipoManual;
  const regla = reglaDe(tipo);

  const items = await tx
    .select({
      cantidad: movimientoItems.cantidad,
      precioNeto: movimientoItems.precioNeto,
      precioBruto: movimientoItems.precioBruto,
      precioAncla: movimientoItems.precioAncla,
      costo: movimientoItems.costo,
      apto: movimientoItems.apto,
      ppp: productos.ppp,
    })
    .from(movimientoItems)
    .innerJoin(productos, eq(productos.id, movimientoItems.productoId))
    .where(eq(movimientoItems.movimientoId, movimientoId));

  // Adenda v1.12 §4 (D-87): hasta que no hay comprobante no hay deuda ni asiento.
  // La venta pendiente ya movió stock (físico) y está en la cola de facturación;
  // el asiento y la deuda nacen al facturar, cargar la externa o marcar sin
  // comprobante (reasentarVenta).
  if (regla.impacto === "ingreso" && mov.estadoFacturacion === "pendiente") {
    await tx
      .delete(ccMovimientos)
      .where(
        and(
          eq(ccMovimientos.movimientoId, movimientoId),
          eq(ccMovimientos.origen, "venta_credito"),
        ),
      );
    return null;
  }

  let costoTotal = 0;
  for (const it of items) {
    const abs = Math.abs(it.cantidad);
    costoTotal += Number(it.costo) || abs * Number(it.ppp);
  }
  costoTotal = redondear(costoTotal);
  const precios = items.map((it) => ({
    cantidad: it.cantidad,
    precioNeto: Number(it.precioNeto) || 0,
    precioBruto: Number(it.precioBruto) || 0,
    ancla: (it.precioAncla as PrecioAncla) ?? "neto",
  }));
  if (Number(mov.envioCobradoBruto) > 0) precios.push(itemEnvio(mov));
  let totalNeto = redondear(precios.reduce((a, it) => a + renglonNeto(it), 0));

  // Adenda v1.5 §5: la externa lleva su número como referencia.
  let refComprobante = "";
  if (mov.estadoFacturacion === "externa") {
    const f = await tx.query.facturas.findFirst({
      where: and(
        eq(facturas.movimientoId, movimientoId),
        eq(facturas.origen, "externa"),
      ),
      columns: { tipoComprobante: true, puntoVenta: true, numero: true },
    });
    if (f)
      refComprobante = ` · Fact. ${f.tipoComprobante} ${String(f.puntoVenta).padStart(5, "0")}-${String(f.numero).padStart(8, "0")} (ext.)`;
  }
  const desc = `${TIPO_LABEL[tipo]} ${movimientoId.slice(0, 8)}${refComprobante}`;
  const ref = { movimientoId };
  const base = {
    fecha: mov.fecha,
    descripcion: desc,
    origen: "movimiento",
    creadorId,
    ref,
  };

  // Venta / venta desde consignación → CMV + Ventas + IVA Débito Fiscal.
  if (regla.impacto === "ingreso") {
    const cuentaMerc =
      regla.consig === "vender"
        ? CUENTAS.mercaderiaConsignacion
        : CUENTAS.mercaderia;
    // Adenda v1.5 §5 / D-36: "sin comprobante" no genera IVA débito — Caja/Deudores
    // contra Ventas por el neto. Pendiente, sistema y externa: con IVA (la pendiente
    // se trata como la que se va a facturar; si después se marca sin comprobante, se
    // regenera el asiento — reasentarVenta).
    // Adenda v1.7: neto e IVA como en el comprobante — si ya tiene factura, sus importes
    // exactos (lo informado a ARCA); si no, el cálculo del tipo que le corresponde al
    // cliente (B: derivados del total con IVA; A: neto + 21 %).
    let iva = 0;
    let detalleIngreso = desgloseIngresos(
      precios.map((i, index) => ({
        ...i,
        tipoItem: index === items.length ? "ENVIO" : "PRODUCTO",
      })),
      totalNeto,
    );
    if (mov.estadoFacturacion !== "sin_comprobante") {
      const f = await tx.query.facturas.findFirst({
        where: and(
          eq(facturas.movimientoId, movimientoId),
          inArray(facturas.tipoComprobante, ["A", "B", "C"]),
        ),
        columns: {
          importeNeto: true,
          importeIva: true,
          itemsJson: true,
          ingresosJson: true,
        },
      });
      if (f) {
        totalNeto = redondear(Number(f.importeNeto));
        iva = redondear(Number(f.importeIva));
        detalleIngreso = f.ingresosJson
          ? JSON.parse(f.ingresosJson)
          : desgloseIngresos(
              f.itemsJson
                ? JSON.parse(f.itemsJson)
                : precios.map((i, index) => ({
                    ...i,
                    tipoItem: index === items.length ? "ENVIO" : "PRODUCTO",
                  })),
              totalNeto,
            );
      } else {
        const cli = mov.clienteId
          ? await tx.query.clientes.findFirst({
              where: eq(clientes.id, mov.clienteId),
              columns: { condicionIva: true },
            })
          : null;
        const imp = importesComprobante(
          tipoFacturaEsperado(cli?.condicionIva),
          precios,
        );
        totalNeto = imp.neto;
        iva = imp.iva;
        detalleIngreso = desgloseIngresos(
          precios.map((i, index) => ({
            ...i,
            tipoItem: index === items.length ? "ENVIO" : "PRODUCTO",
          })),
          totalNeto,
        );
      }
    }
    const totalConIva = redondear(totalNeto + iva);
    const cuentaCobro =
      mov.medioPago === "efectivo" ? CUENTAS.caja : CUENTAS.deudoresPorVentas;
    // La deuda en la cuenta corriente nace con el comprobante (D-87).
    const [ccVenta] = await tx
      .select({ id: ccMovimientos.id })
      .from(ccMovimientos)
      .where(
        and(
          eq(ccMovimientos.movimientoId, movimientoId),
          eq(ccMovimientos.origen, "venta_credito"),
        ),
      )
      .limit(1);
    if (ccVenta)
      await tx
        .update(ccMovimientos)
        .set({ debe: String(totalConIva) })
        .where(eq(ccMovimientos.id, ccVenta.id));
    else if (mov.medioPago !== "efectivo" && mov.clienteId && totalConIva > 0)
      await tx.insert(ccMovimientos).values({
        entidadTipo: "cliente",
        entidadId: mov.clienteId,
        fecha: mov.fecha,
        concepto: `${TIPO_LABEL[tipo]} a crédito`,
        debe: String(totalConIva),
        haber: "0",
        origen: "venta_credito",
        medioPago: "credito",
        movimientoId,
        creadoPor: creadorId,
      });
    return insertarAsiento(tx, {
      ...base,
      lineas: [
        {
          codigo: CUENTAS.cmv,
          debe: costoTotal,
          haber: 0,
          concepto: "Costo de la mercadería vendida",
        },
        {
          codigo: cuentaMerc,
          debe: 0,
          haber: costoTotal,
          concepto: "Baja de mercadería",
        },
        { codigo: cuentaCobro, debe: totalConIva, haber: 0 },
        { codigo: CUENTAS.ventas, debe: 0, haber: detalleIngreso.productos },
        { codigo: "4.1.3", debe: 0, haber: detalleIngreso.envio },
        { codigo: "4.1.2", debe: 0, haber: detalleIngreso.libre },
        ...(iva
          ? [{ codigo: CUENTAS.ivaDebitoFiscal, debe: 0, haber: iva }]
          : []),
      ],
    });
  }

  // Salidas no-venta y co-branding → Gasto / Mercadería.
  if (regla.impacto === "salida_no_venta" || regla.impacto === "co_branding") {
    return insertarAsiento(tx, {
      ...base,
      lineas: [
        { codigo: CUENTAS.gastosOperativos, debe: costoTotal, haber: 0 },
        { codigo: CUENTAS.mercaderia, debe: 0, haber: costoTotal },
      ],
    });
  }

  // Consignación (entrega/devolución) → transferencia entre cuentas de Mercadería.
  if (regla.impacto === "neutro") {
    if (regla.consig === "entregar") {
      return insertarAsiento(tx, {
        ...base,
        lineas: [
          {
            codigo: CUENTAS.mercaderiaConsignacion,
            debe: costoTotal,
            haber: 0,
          },
          { codigo: CUENTAS.mercaderia, debe: 0, haber: costoTotal },
        ],
      });
    }
    if (regla.consig === "devolver") {
      // Adenda v1.12 (D-88): lo apto vuelve a depósito; lo no apto es baja (5.1.8).
      let apto = 0;
      let noApto = 0;
      for (const it of items) {
        const c = Number(it.costo) || Math.abs(it.cantidad) * Number(it.ppp);
        if (it.apto === false) noApto += c;
        else apto += c;
      }
      apto = redondear(apto);
      noApto = redondear(noApto);
      return insertarAsiento(tx, {
        ...base,
        lineas: [
          ...(apto
            ? [{ codigo: CUENTAS.mercaderia, debe: apto, haber: 0 }]
            : []),
          ...(noApto
            ? [
                {
                  codigo: CUENTAS.faltantesInventario,
                  debe: noApto,
                  haber: 0,
                  concepto: "Devolución no apta (roto / vencido)",
                },
              ]
            : []),
          {
            codigo: CUENTAS.mercaderiaConsignacion,
            debe: 0,
            haber: redondear(apto + noApto),
          },
        ],
      });
    }
    return null;
  }

  // Ajuste: suma → carga inicial (Mercadería / Capital); resta → pérdida.
  if (regla.impacto === "ajuste") {
    const suma = items.some((it) => it.cantidad > 0);
    return insertarAsiento(tx, {
      ...base,
      lineas: suma
        ? [
            { codigo: CUENTAS.mercaderia, debe: costoTotal, haber: 0 },
            { codigo: CUENTAS.capitalInicial, debe: 0, haber: costoTotal },
          ]
        : [
            { codigo: CUENTAS.gastosOperativos, debe: costoTotal, haber: 0 },
            { codigo: CUENTAS.mercaderia, debe: 0, haber: costoTotal },
          ],
    });
  }

  return null;
}

/**
 * Asiento de una nota de crédito (adenda v1.3 §3): reversa Ventas + IVA
 * Débito Fiscal proporcional al importe notado; si hubo devolución física,
 * reversa también CMV/Mercadería por el costo de las unidades devueltas.
 */
export async function generarAsientoNotaCredito(
  tx: Tx,
  args: {
    movimientoId: string;
    fecha: string;
    importeNeto: number;
    importeIva: number;
    importeTotal: number;
    medioPago: string | null;
    esConsignacion: boolean;
    /** Costo a reversar (0 si no hubo devolución física). */
    costoDevuelto: number;
    creadorId: string | null;
    descripcion: string;
  },
): Promise<string | null> {
  const cuentaCobro = CUENTAS.deudoresPorVentas;

  const lineas: LineaSpec[] = [
    {
      codigo: CUENTAS.ventas,
      debe: args.importeNeto,
      haber: 0,
      concepto: "Reversa por NC",
    },
    {
      codigo: CUENTAS.ivaDebitoFiscal,
      debe: args.importeIva,
      haber: 0,
      concepto: "Reversa por NC",
    },
    { codigo: cuentaCobro, debe: 0, haber: args.importeTotal },
  ];

  if (args.costoDevuelto > 0) {
    const cuentaMerc = args.esConsignacion
      ? CUENTAS.mercaderiaConsignacion
      : CUENTAS.mercaderia;
    lineas.push(
      {
        codigo: cuentaMerc,
        debe: args.costoDevuelto,
        haber: 0,
        concepto: "Devolución física",
      },
      {
        codigo: CUENTAS.cmv,
        debe: 0,
        haber: args.costoDevuelto,
        concepto: "Devolución física",
      },
    );
  }

  return insertarAsiento(tx, {
    fecha: args.fecha,
    descripcion: args.descripcion,
    origen: "nota_credito",
    creadorId: args.creadorId,
    ref: { movimientoId: args.movimientoId },
    lineas,
  });
}

/** Compra de insumos → Mercadería / (Caja|Banco o Proveedores a pagar). */
export async function generarAsientoCompra(
  tx: Tx,
  compraId: string,
  creadorId: string | null,
): Promise<string | null> {
  const compra = await tx.query.comprasInsumo.findFirst({
    where: eq(comprasInsumo.id, compraId),
    columns: { fecha: true, total: true, medioPago: true },
  });
  if (!compra) throw new Error("No encontré la compra.");

  const total = redondear(Number(compra.total));
  const contra = CUENTAS.proveedoresAPagar;

  return insertarAsiento(tx, {
    fecha: compra.fecha,
    descripcion: `Compra de insumos ${compraId.slice(0, 8)}`,
    origen: "compra",
    creadorId,
    ref: { compraId },
    lineas: [
      { codigo: "1.1.6", debe: total, haber: 0 },
      { codigo: contra, debe: 0, haber: total },
    ],
  });
}

/**
 * Cierre de orden de producción. El consumo de insumos y la entrada de
 * terminado son neutros dentro de Mercadería; solo la fabricación cobrada
 * es un hecho de caja que capitaliza en el valor del terminado.
 */
export async function generarAsientoProduccion(
  tx: Tx,
  ordenId: string,
  creadorId: string | null,
): Promise<string | null> {
  const orden = await tx.query.ordenesProduccion.findFirst({
    where: eq(ordenesProduccion.id, ordenId),
    columns: { fechaCierre: true, fechaPrevista: true, costoMp: true },
  });
  if (!orden) throw new Error("No encontré la orden.");

  const fab = redondear(Number(orden.costoMp ?? 0));
  if (fab === 0) return null;

  return insertarAsiento(tx, {
    fecha: orden.fechaCierre ?? orden.fechaPrevista,
    descripcion: `Fabricación · orden ${ordenId.slice(0, 8)}`,
    origen: "produccion",
    creadorId,
    ref: { ordenId },
    lineas: [
      {
        codigo: CUENTAS.mercaderia,
        debe: fab,
        haber: 0,
        concepto: "Materia prima incorporada al terminado",
      },
      { codigo: "1.1.6", debe: 0, haber: fab, concepto: "Consumo de insumos" },
    ],
  });
}

/** Baja de insumo → Pérdida por insumos / Mercadería. */
export async function generarAsientoBaja(
  tx: Tx,
  bajaId: string,
  creadorId: string | null,
): Promise<string | null> {
  const baja = await tx.query.bajasInsumo.findFirst({
    where: eq(bajasInsumo.id, bajaId),
    columns: { fecha: true, monto: true },
  });
  if (!baja) throw new Error("No encontré la baja.");

  const m = redondear(Number(baja.monto));
  return insertarAsiento(tx, {
    fecha: baja.fecha,
    descripcion: `Baja de insumo ${bajaId.slice(0, 8)}`,
    origen: "baja",
    creadorId,
    ref: { bajaId },
    lineas: [
      { codigo: CUENTAS.perdidaInsumos, debe: m, haber: 0 },
      { codigo: "1.1.6", debe: 0, haber: m },
    ],
  });
}

/** Cobro de cliente (haber en su CC) → Caja|Banco / Deudores por ventas. */
export async function generarAsientoCobro(
  tx: Tx,
  ccMovimientoId: string,
  creadorId: string | null,
): Promise<string | null> {
  const cc = await tx.query.ccMovimientos.findFirst({
    where: eq(ccMovimientos.id, ccMovimientoId),
    columns: { fecha: true, haber: true, medioPago: true },
  });
  if (!cc) throw new Error("No encontré el movimiento de cuenta corriente.");

  const m = redondear(Number(cc.haber));
  return insertarAsiento(tx, {
    fecha: cc.fecha,
    descripcion: `Cobro ${ccMovimientoId.slice(0, 8)}`,
    origen: "cobro",
    creadorId,
    ref: { ccMovimientoId },
    lineas: [
      {
        codigo: cuentaMedioPago(cc.medioPago) ?? CUENTAS.caja,
        debe: m,
        haber: 0,
      },
      { codigo: CUENTAS.deudoresPorVentas, debe: 0, haber: m },
    ],
  });
}

/** Pago a proveedor (debe en su CC) → Proveedores a pagar / Caja|Banco. */
export async function generarAsientoPago(
  tx: Tx,
  ccMovimientoId: string,
  creadorId: string | null,
): Promise<string | null> {
  const cc = await tx.query.ccMovimientos.findFirst({
    where: eq(ccMovimientos.id, ccMovimientoId),
    columns: { fecha: true, debe: true, medioPago: true },
  });
  if (!cc) throw new Error("No encontré el movimiento de cuenta corriente.");

  const m = redondear(Number(cc.debe));
  return insertarAsiento(tx, {
    fecha: cc.fecha,
    descripcion: `Pago a proveedor ${ccMovimientoId.slice(0, 8)}`,
    origen: "pago",
    creadorId,
    ref: { ccMovimientoId },
    lineas: [
      { codigo: CUENTAS.proveedoresAPagar, debe: m, haber: 0 },
      {
        codigo: cuentaMedioPago(cc.medioPago) ?? CUENTAS.caja,
        debe: 0,
        haber: m,
      },
    ],
  });
}
