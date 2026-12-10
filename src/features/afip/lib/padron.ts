import "server-only";

import { XMLParser } from "fast-xml-parser";

import type { CondicionIva, DatosPadron } from "@/features/clientes/schema";
import { soapPost } from "./soap";
import { obtenerTicketWsaa } from "./wsaa";

/**
 * Consulta de padrón de ARCA (adenda v1.4 §2.6), con el mismo certificado que
 * la facturación. Los servicios se autorizan aparte en el "Administrador de
 * Relaciones de Clave Fiscal" (ticket del módulo de reportes).
 *
 * - Constancia de inscripción (ex padrón A5): razón social, domicilio fiscal
 *   y condición frente al IVA. Es el que alcanza para todo.
 * - Padrón A13: razón social y domicilio (sin IVA). Respaldo si el primero
 *   no está autorizado o no devuelve datos.
 *
 * Nunca es requisito (D-27): quien llama muestra el error y sigue.
 */

const URL_A5 =
  process.env.AFIP_PADRON_A5_URL ??
  "https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA5";
const URL_A13 =
  process.env.AFIP_PADRON_A13_URL ??
  "https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA13";
/** Nombre del servicio en WSAA. ARCA renombró ws_sr_padron_a5. */
const SERVICIO_A5 = process.env.AFIP_PADRON_A5_SERVICIO ?? "ws_sr_constancia_inscripcion";
const SERVICIO_A13 = "ws_sr_padron_a13";

const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });

type Obj = Record<string, unknown>;
const arr = <T>(x: T | T[] | undefined | null): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const str = (x: unknown) => (x == null ? null : String(x).trim() || null);

/** "HIPOLITO YRIGOYEN 8800" → "Hipolito Yrigoyen 8800" (siglas societarias en mayúscula). */
function capitalizar(s: string | null): string | null {
  if (!s) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s(/-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())
    .replace(/\bS\.?\s?(r\.?\s?l|a\.?\s?s|a|c|h)\.?(?=\s|$)/gi, (m) => m.toUpperCase());
}

function provincia(p: string | null): string | null {
  if (!p) return null;
  const u = p.toUpperCase();
  if (u.includes("CIUDAD AUTONOMA") || u === "CAPITAL FEDERAL") return "CABA";
  return capitalizar(p);
}

async function llamar(url: string, ns: string, metodo: string, servicio: string, cuit: string) {
  const t = await obtenerTicketWsaa(servicio);
  const envelope =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:a="${ns}">` +
    `<soapenv:Header/><soapenv:Body><a:${metodo}>` +
    `<token>${t.token}</token><sign>${t.sign}</sign>` +
    `<cuitRepresentada>${t.cuit}</cuitRepresentada><idPersona>${cuit}</idPersona>` +
    `</a:${metodo}></soapenv:Body></soapenv:Envelope>`;
  const text = await soapPost(url, envelope, '""');
  const body = parser.parse(text)?.Envelope?.Body;
  if (body?.Fault) throw new Error(String(body.Fault.faultstring ?? "fallo desconocido"));
  const ret = body?.[`${metodo}Response`]?.personaReturn as Obj | undefined;
  if (!ret) throw new Error("respuesta inesperada");
  return ret;
}

function nombreDe(p: Obj): string | null {
  return (
    str(p.razonSocial) ??
    ([str(p.apellido), str(p.nombre)].filter(Boolean).join(" ") || null)
  );
}

async function consultarA5(cuit: string): Promise<DatosPadron> {
  const r = await llamar(URL_A5, "http://a5.soap.ws.server.puc.sr/", "getPersona_v2", SERVICIO_A5, cuit);
  const gen = r.datosGenerales as Obj | undefined;
  if (!gen) {
    const err = (r.errorConstancia as Obj | undefined)?.error;
    throw new Error(arr(err as string | string[]).join(" ") || "sin datos");
  }
  const dom = (gen.domicilioFiscal ?? {}) as Obj;

  let condicionIva: CondicionIva | null = "consumidor_final";
  if (r.datosMonotributo) condicionIva = "monotributo";
  else {
    const imp = arr((r.datosRegimenGeneral as Obj | undefined)?.impuesto as Obj | Obj[]).map((i) =>
      Number(i.idImpuesto),
    );
    if (imp.includes(30)) condicionIva = "responsable_inscripto";
    else if (imp.includes(32)) condicionIva = "exento";
  }

  return {
    razonSocial: capitalizar(nombreDe(gen)) ?? "",
    condicionIva,
    domCalle: capitalizar(str(dom.direccion)),
    domLocalidad: capitalizar(str(dom.localidad)) ?? capitalizar(str(dom.descripcionProvincia)),
    domProvincia: provincia(str(dom.descripcionProvincia)),
    domCp: str(dom.codPostal),
  };
}

async function consultarA13(cuit: string): Promise<DatosPadron> {
  const r = await llamar(URL_A13, "http://a13.soap.ws.server.puc.sr/", "getPersona", SERVICIO_A13, cuit);
  const p = r.persona as Obj | undefined;
  if (!p) throw new Error("sin datos");
  const doms = arr(p.domicilio as Obj | Obj[]);
  const dom = doms.find((d) => String(d.tipoDomicilio).toUpperCase() === "FISCAL") ?? doms[0] ?? {};
  return {
    razonSocial: capitalizar(nombreDe(p)) ?? "",
    condicionIva: null, // A13 no informa IVA
    domCalle: capitalizar(str(dom.direccion)),
    domLocalidad: capitalizar(str(dom.localidad)),
    domProvincia: provincia(str(dom.descripcionProvincia)),
    domCp: str(dom.codigoPostal),
  };
}

export async function consultarPadron(
  cuit: string,
): Promise<{ ok: true; datos: DatosPadron } | { ok: false; error: string }> {
  const errores: string[] = [];
  for (const [nombre, fn] of [
    ["constancia", consultarA5],
    ["A13", consultarA13],
  ] as const) {
    try {
      const datos = await fn(cuit);
      if (datos.razonSocial) return { ok: true, datos };
      errores.push(`${nombre}: sin datos`);
    } catch (e) {
      errores.push(`${nombre}: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  return { ok: false, error: errores.join(" · ") };
}
