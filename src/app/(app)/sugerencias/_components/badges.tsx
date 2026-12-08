import { Badge } from "@/components/ui/badge";
import {
  ESTADO_LABEL,
  PRIORIDAD_LABEL,
  type Estado,
  type Prioridad,
} from "@/features/sugerencias/schema";
import { cn } from "@/lib/utils";

const ESTADO_CLASE: Record<Estado, string> = {
  nuevo: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  en_analisis: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  en_curso: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  resuelto: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  descartado: "bg-muted text-muted-foreground",
};

export function EstadoBadge({ estado }: { estado: string }) {
  const e = estado as Estado;
  return (
    <Badge variant="secondary" className={cn(ESTADO_CLASE[e])}>
      {ESTADO_LABEL[e] ?? estado}
    </Badge>
  );
}

export function PrioridadBadge({ prioridad }: { prioridad: string }) {
  const p = prioridad as Prioridad;
  if (p === "urgente") return <Badge variant="destructive">Urgente</Badge>;
  return (
    <span className="text-xs text-muted-foreground">
      {PRIORIDAD_LABEL[p] ?? prioridad}
    </span>
  );
}
