import { z } from "zod";
import PDFDocument from "pdfkit";
import { getSessionUser } from "@/lib/auth";
import { historialStock } from "@/features/stock/queries";
import { fmtDate,fmtMoney } from "@/lib/format";
export const runtime="nodejs";
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
  const u=await getSessionUser();if(!u)return new Response("No autorizado",{status:401});
  const {id}=await params;if(!z.uuid().safeParse(id).success)return new Response("No encontrado",{status:404});
  const c=(await historialStock()).find(c=>c.id===id&&c.estado==="CONFIRMADO");if(!c)return new Response("No encontrado",{status:404});
  const doc=new PDFDocument({size:"A4",margin:45}),chunks:Buffer[]=[];
  const output=new Promise<Buffer>((resolve,reject)=>{doc.on("data",chunk=>chunks.push(chunk));doc.on("end",()=>resolve(Buffer.concat(chunks)));doc.on("error",reject);});
  doc.font("Helvetica-Bold").fontSize(20).text("Maitén · Acta de control de stock");doc.moveDown().font("Helvetica").fontSize(11).text(`Fecha: ${fmtDate(c.fecha)} · Tipo: ${c.tipo}`).text(`Usuario: ${c.usuario} · Referencia: ${c.id}`).text(`Lotes contados: ${c.lotesContados} · Con diferencia: ${c.lotesConDiferencia}`).text(`Faltante: ${c.faltanteU} u · Sobrante: ${c.sobranteU} u · Impacto PPP: ${fmtMoney(c.impacto)}`);
  if(c.destinoBaja)doc.text(`Destino de la baja: ${c.destinoBaja} · Retira consignación: ${c.retirarConsignacion?"Sí":"No"}`);
  if(c.asientoId)doc.text(`Asiento: ${c.asientoId}`);
  for(const l of c.lineas){if(doc.y>675)doc.addPage();doc.moveDown().font("Helvetica-Bold").text(`${l.producto} · ${l.lote}`).font("Helvetica").text(`Sistema: ${l.segunSistema} u · Contado: ${l.contado??"No contado"} · Diferencia: ${l.diferencia??"—"} u`).text(`PPP: ${fmtMoney(l.ppp)} · Motivo: ${l.motivo}`).text(`Nota: ${l.nota??"—"}`);}
  doc.moveDown().fontSize(9).text("Registro inmutable del control de inventario. Las correcciones se realizan mediante un nuevo conteo.");doc.end();
  return new Response(new Uint8Array(await output),{headers:{"Content-Type":"application/pdf","Content-Disposition":`inline; filename="conteo-${id.slice(0,8)}.pdf"`,"Cache-Control":"private, no-store"}});
}
