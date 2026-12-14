import { fmtDate } from "@/lib/format";
export function Fecha({value}:{value:string|Date|null|undefined}){return <time dateTime={value instanceof Date?value.toISOString():value??undefined}>{fmtDate(value)}</time>;}
