import "server-only";

import {
  ESTADO_LABEL,
  MODULO_LABEL,
  PRIORIDAD_LABEL,
  TIPO_LABEL,
  type Estado,
  type Modulo,
  type Prioridad,
  type Tipo,
} from "../schema";

/**
 * Avisos por mail del módulo de reportes (adenda v1.6 §3.6), vía Resend como
 * las facturas. Nunca lanza: un mail que no sale no debe tirar la acción.
 * Se llaman dentro de `after()` para no demorar la respuesta.
 * WhatsApp para Urgentes queda fuera: "si no es fácil, solo mail".
 */

type Mail = { to: string[]; subject: string; html: string };

async function enviar(mail: Mail): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!apiKey || !from || mail.to.length === 0) return;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, ...mail }),
    });
    if (!res.ok) {
      console.error(`Aviso de reporte: Resend ${res.status}`, (await res.text()).slice(0, 200));
    }
  } catch (e) {
    console.error("Aviso de reporte: fallo de red", e);
  }
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const parrafos = (s: string) =>
  esc(s)
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
    .join("");

export async function avisarNuevo(args: {
  to: string[];
  url: string;
  numero: number;
  tipo: Tipo;
  modulo: Modulo;
  prioridad: Prioridad;
  titulo: string;
  descripcion: string;
  autor: string;
}) {
  const urgente = args.prioridad === "urgente";
  await enviar({
    to: args.to,
    subject: `${urgente ? "[URGENTE] " : ""}Maitén #${args.numero} · ${TIPO_LABEL[args.tipo]} en ${MODULO_LABEL[args.modulo]}: ${args.titulo}`,
    html:
      `<p><b>${esc(args.autor)}</b> cargó un reporte nuevo.</p>` +
      `<p>Tipo: ${TIPO_LABEL[args.tipo]} · Módulo: ${MODULO_LABEL[args.modulo]} · ` +
      `Prioridad: ${urgente ? "<b style=\"color:#b91c1c\">Urgente</b>" : PRIORIDAD_LABEL[args.prioridad]}</p>` +
      `<h3>${esc(args.titulo)}</h3>` +
      (args.descripcion ? parrafos(args.descripcion) : "") +
      `<p><a href="${esc(args.url)}">Ver el reporte #${args.numero}</a></p>`,
  });
}

export async function avisarNovedad(args: {
  to: string[];
  url: string;
  numero: number;
  titulo: string;
  autor: string;
  texto: string;
  estadoNuevo?: Estado | null;
}) {
  const cambio = args.estadoNuevo
    ? `pasó el reporte a <b>${ESTADO_LABEL[args.estadoNuevo]}</b>`
    : "comentó";
  await enviar({
    to: args.to,
    subject: args.estadoNuevo
      ? `Maitén #${args.numero} → ${ESTADO_LABEL[args.estadoNuevo]}: ${args.titulo}`
      : `Maitén #${args.numero} · nuevo comentario: ${args.titulo}`,
    html:
      `<p><b>${esc(args.autor)}</b> ${cambio} en <b>#${args.numero} ${esc(args.titulo)}</b>:</p>` +
      `<blockquote style="border-left:3px solid #ddd;margin:0;padding-left:12px">${parrafos(args.texto)}</blockquote>` +
      `<p><a href="${esc(args.url)}">Ver el reporte</a></p>`,
  });
}
