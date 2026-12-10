export function sugerenciaTexto(texto: string) {
  const t = texto.toUpperCase();
  if (t.includes("IVA")) return "1.1.7";
  if (/COMISION|COM\.|COM /.test(t)) return "5.2.1";
  if (/IMPUESTO|LEY 25.4|25413/.test(t)) return "5.2.2";
  if (/PERCEPCION|SIRCREB/.test(t)) return "5.2.4";
  if (/INTERES|SELLADO/.test(t)) return "5.2.5";
  return null;
}
