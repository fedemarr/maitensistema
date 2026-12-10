import { z } from "zod";
const fecha = z.iso.date();
const monto = z.number().finite().nonnegative().max(99999999999);
export const comprobanteInput = z
  .object({
    proveedorId: z.uuid(),
    rubroId: z.uuid(),
    tipo: z.enum(["A", "B", "C", "RECIBO", "SIN_COMPROBANTE"]),
    numero: z.string().trim().max(80),
    fechaEmision: fecha,
    vencimiento: fecha,
    periodoDevengado: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    importe: monto.positive(),
    alicuotaIva: z.union([z.literal(21), z.literal(10.5), z.literal(0)]),
    pdfPath: z.string().max(300).nullable().optional(),
  })
  .refine(
    (d) => d.tipo === "SIN_COMPROBANTE" || d.numero.length > 0,
    "El número es obligatorio.",
  );
export type ComprobanteInput = z.infer<typeof comprobanteInput>;
export const documentoInput = z.object({
  tipo: z.enum(["recibo", "orden_pago"]),
  terceroId: z.uuid(),
  fecha,
  descripcion: z.string().trim().max(500).default(""),
  imputaciones: z
    .array(
      z.object({
        id: z.uuid(),
        clase: z.enum(["factura", "movimiento", "proveedor"]),
        importe: monto.positive(),
      }),
    )
    .max(200),
  medios: z
    .array(
      z.object({
        cuentaId: z.uuid(),
        importe: monto.positive(),
        referencia: z.string().max(150).optional(),
      }),
    )
    .max(20),
  diferenciaTipo: z
    .enum(["abierta", "comision", "redondeo", "descuento"])
    .default("abierta"),
  comisionIva: z.boolean().default(false),
  creditoUsado: monto.default(0),
  confirmarSaldo: z.boolean().default(false),
});
export type DocumentoInput = z.infer<typeof documentoInput>;
export const movimientoDineroInput = z.object({
  tipo: z.enum(["otro_ingreso", "otro_egreso", "transferencia"]),
  fecha,
  cuentaId: z.uuid(),
  destinoId: z.uuid().optional(),
  cuentaContableId: z.uuid().optional(),
  importe: monto.positive(),
  descripcion: z.string().trim().min(3).max(500),
  costoRescate: monto.optional(),
  confirmarSaldo: z.boolean().default(false),
});
export type MovimientoDineroInput = z.infer<typeof movimientoDineroInput>;
export function centavos(n: number) {
  return Math.round((n + Number.EPSILON) * 100);
}
export function dinero(n: number) {
  return centavos(n) / 100;
}
export function calcularDocumento(
  recibido: number,
  imputado: number,
  tipo: string,
  decision: string,
  credito = 0,
) {
  const disponible = centavos(recibido) + centavos(credito),
    objetivo = centavos(imputado);
  if (tipo === "orden_pago" && !["abierta", "descuento"].includes(decision))
    throw new Error("Diferencia inválida para orden de pago.");
  if (tipo === "recibo" && decision === "descuento")
    throw new Error("Elegí comisión o redondeo para un recibo.");
  const diferencia = Math.max(0, objetivo - disponible);
  return {
    aplicado:
      (decision === "abierta" ? Math.min(objetivo, disponible) : objetivo) /
      100,
    aCuenta: Math.max(0, disponible - objetivo) / 100,
    ajuste: (decision === "abierta" ? 0 : diferencia) / 100,
  };
}
export function importesProveedor(
  tipo: string,
  importe: number,
  alicuota: number,
) {
  const neto = dinero(importe),
    iva = tipo === "A" ? dinero((neto * alicuota) / 100) : 0;
  return { neto, iva, total: dinero(neto + iva) };
}
export function sumarDias(fecha: string, dias: number) {
  const d = new Date(fecha + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
export function hoy() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date());
}
export const etiquetaDocumento = (tipo: string, n: number) =>
  `${tipo === "recibo" ? "R" : tipo === "orden_pago" ? "OP" : tipo === "devolucion_cliente" ? "DEV" : "T"}-${String(n).padStart(4, "0")}`;
