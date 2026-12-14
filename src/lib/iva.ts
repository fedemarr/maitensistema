import { CONDICION_IVA_LABEL,CONDICION_IVA_PILL,type CondicionIva } from "@/features/clientes/schema";
export function etiquetaIva(valor:string|null|undefined){return CONDICION_IVA_LABEL[valor as CondicionIva]??"Sin informar";}
export function pastillaIva(valor:string,proveedor=false){return proveedor&&valor==="monotributo"?"Mono · Fact. C":CONDICION_IVA_PILL[valor as CondicionIva]??etiquetaIva(valor);}
