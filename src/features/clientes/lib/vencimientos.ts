/**
 * Vencimientos de la cuenta corriente de un cliente (adenda v1.4 §3).
 * Cada cargo (debe) vence en fecha + plazo del cliente; los cobros (haber) se
 * imputan FIFO al cargo más viejo. Puro: lo usan la lista y la ficha.
 */

export type MovCc = { id: string; fecha: string; debe: number; haber: number };

export type CargoCc = { id: string; vence: string | null; pendiente: number; vencido: boolean };

/** Hoy en Argentina, "YYYY-MM-DD". */
export function hoyArg(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date());
}

export function sumarDias(fecha: string, dias: number): string {
  const [y, m, d] = fecha.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + dias));
  return x.toISOString().slice(0, 10);
}

/** Plazo efectivo: el de cta. cte. o 0 si es de contado (vence en el día). */
export function plazoEfectivo(c: { condicionPago: string; plazoDias: number | null }): number {
  return c.condicionPago === "cta_cte" ? (c.plazoDias ?? 0) : 0;
}

export function analizarCc(
  movs: MovCc[],
  plazo: number,
  hoy = hoyArg(),
): { saldo: number; vencido: number; cargos: Map<string, CargoCc> } {
  const orden = [...movs].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  let cobros = orden.reduce((a, m) => a + m.haber, 0);
  const saldo = orden.reduce((a, m) => a + m.debe - m.haber, 0);
  let vencido = 0;
  const cargos = new Map<string, CargoCc>();
  for (const m of orden) {
    if (m.debe <= 0) continue;
    const pendiente = Math.max(0, m.debe - cobros);
    cobros = Math.max(0, cobros - m.debe);
    const vence = sumarDias(m.fecha, plazo);
    const esVencido = pendiente > 0.005 && vence < hoy;
    if (esVencido) vencido += pendiente;
    cargos.set(m.id, { id: m.id, vence, pendiente, vencido: esVencido });
  }
  return { saldo, vencido: Math.round(vencido * 100) / 100, cargos };
}
