import { createHash } from "node:crypto";
import { read, utils, SSF } from "xlsx";
export function numeroArg(v: unknown): number {
  if (typeof v === "number") return v;
  const s = String(v ?? "")
    .trim()
    .replace(/[^\d,.-]/g, "");
  return (
    Number(s.includes(",") ? s.replaceAll(".", "").replace(",", ".") : s) || 0
  );
}
function fecha(v: unknown): string | null {
  if (typeof v === "number") {
    const d = SSF.parse_date_code(v);
    return d
      ? `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`
      : null;
  }
  const s = String(v ?? "").trim(),
    m = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}
export type LineaImportada = {
  fecha: string;
  fechaValor: string | null;
  descripcion: string;
  codigo: string;
  documento: string;
  oficina: string;
  detalle: string;
  cuit: string | null;
  importe: number;
  saldo: number | null;
  huella: string;
  crudo: string;
};
export function leerExtracto(buffer: Buffer, cuentaId: string) {
  const wb = read(buffer, {
    type: "buffer",
    cellDates: false,
    sheetRows: 20005,
  });
  const rows = utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], {
    header: 1,
    defval: "",
  });
  const normal = (v: unknown) =>
    String(v ?? "")
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const inicio = rows.findIndex((r) => normal(r[0]) === "fecha");
  if (inicio < 0)
    throw new Error(
      "No se encontró la fila de encabezados Fecha del extracto.",
    );
  const headers = rows[inicio].map(normal),
    col = (pat: string) => headers.findIndex((h) => h.includes(pat));
  const fechaValor = col("valor"),
    concepto = col("concepto") >= 0 ? col("concepto") : col("descripcion"),
    codigo = col("codigo"),
    credito = col("credito"),
    debito = col("debito"),
    importeCol = col("importe"),
    detalle = col("detalle"),
    saldoCol = col("saldo"),
    oficina = col("oficina"),
    doc = col("documento");
  if (concepto < 0 || ((credito < 0 || debito < 0) && importeCol < 0))
    throw new Error(
      "El archivo necesita Concepto/Descripción y Crédito/Débito o Importe.",
    );
  const lineas: LineaImportada[] = [];
  const ocurrencias = new Map<string, number>();
  for (const r of rows.slice(inicio + 1)) {
    const f = fecha(r[0]);
    if (!f) continue;
    const importe =
      importeCol >= 0
        ? numeroArg(r[importeCol])
        : numeroArg(r[credito]) + numeroArg(r[debito]);
    if (!importe) continue;
    const descripcion = String(r[concepto] ?? "").trim(),
      det = String(r[detalle] ?? "").trim(),
      cod = codigo >= 0 ? String(r[codigo] ?? "").padStart(3, "0") : "";
    const texto = `${descripcion} ${det}`,
      cuit = texto.match(/\b(\d{11})\b/)?.[1] ?? null;
    const saldoTexto = r
      .map(String)
      .find((s) => s.includes("Saldo Disponible:"));
    const saldo =
      saldoCol >= 0 && r[saldoCol] !== ""
        ? numeroArg(r[saldoCol])
        : saldoTexto
          ? numeroArg(saldoTexto.split(":")[1])
          : null;
    const base = JSON.stringify([cuentaId, f, cod, importe, descripcion, det]),
      ordinal = (ocurrencias.get(base) ?? 0) + 1;
    ocurrencias.set(base, ordinal);
    lineas.push({
      fecha: f,
      fechaValor: fechaValor >= 0 ? fecha(r[fechaValor]) : null,
      descripcion,
      codigo: cod,
      documento: String(r[doc] ?? ""),
      oficina: String(r[oficina] ?? ""),
      detalle: det,
      cuit,
      importe,
      saldo,
      huella: createHash("sha256")
        .update(base + ":" + ordinal)
        .digest("hex"),
      crudo: JSON.stringify(r),
    });
  }
  const cabecera = rows.slice(0, inicio).flat().map(String);
  const si = cabecera.findIndex((s) => /^Saldo\s*:/i.test(s));
  const saldoCabecera =
    si >= 0
      ? cabecera[si].split(":")[1]?.trim() ||
        (cabecera.slice(si + 1).find((s) => s.trim()) ?? null)
      : null;
  return {
    lineas,
    saldoFinal: saldoCabecera
      ? numeroArg(saldoCabecera)
      : (lineas.find((l) => l.saldo !== null)?.saldo ?? null),
  };
}
export function coincidencias<
  T extends { id: string; fecha: string; importe: string | number },
>(
  sistema: T[],
  extracto: { id: string; fecha: string; importe: string | number }[],
) {
  const usados = new Set<string>(),
    pares: { sistemaId: string; extractoId: string; diferencia: number }[] = [];
  for (const e of extracto) {
    const candidatos = sistema.filter(
      (s) =>
        !usados.has(s.id) &&
        Math.sign(Number(s.importe)) === Math.sign(Number(e.importe)) &&
        Math.abs(new Date(s.fecha).getTime() - new Date(e.fecha).getTime()) <=
          5 * 86400000,
    );
    const exactos = candidatos.filter(
      (s) => Math.abs(Number(s.importe) - Number(e.importe)) < 0.005,
    );
    if (exactos.length === 1) {
      usados.add(exactos[0].id);
      pares.push({ sistemaId: exactos[0].id, extractoId: e.id, diferencia: 0 });
    }
  }
  return pares;
}
export function sugerenciaTexto(texto: string) {
  const t = texto.toUpperCase();
  if (t.includes("IVA")) return "1.1.7";
  if (/COMISION|COM\.|COM /.test(t)) return "5.2.1";
  if (/IMPUESTO|LEY 25.4|25413/.test(t)) return "5.2.2";
  if (/PERCEPCION|SIRCREB/.test(t)) return "5.2.4";
  if (/INTERES|SELLADO/.test(t)) return "5.2.5";
  return null;
}
