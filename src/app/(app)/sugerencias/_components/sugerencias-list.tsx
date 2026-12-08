"use client";

import { PaperclipIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { SugerenciaListItem } from "@/features/sugerencias/queries";
import {
  ESTADO_LABEL,
  ESTADOS,
  MODULO_LABEL,
  MODULOS,
  TIPO_LABEL,
  TIPOS,
  esAbierto,
  type Modulo,
  type Tipo,
} from "@/features/sugerencias/schema";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";

import { EstadoBadge, PrioridadBadge } from "./badges";

const TODOS = "__todos__";
const ABIERTOS = "__abiertos__";

type Opcion = { value: string; label: string };

function Filtro({
  label,
  value,
  onChange,
  opciones,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  opciones: Opcion[];
}) {
  return (
    <Select items={opciones} value={value} onValueChange={(v) => onChange(v ?? TODOS)}>
      <SelectTrigger className="min-w-40" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {opciones.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const OPC_ESTADO: Opcion[] = [
  { value: ABIERTOS, label: "Abiertos" },
  { value: TODOS, label: "Todos los estados" },
  ...ESTADOS.map((e) => ({ value: e, label: ESTADO_LABEL[e] })),
];
const OPC_MODULO: Opcion[] = [
  { value: TODOS, label: "Todos los módulos" },
  ...MODULOS.map((m) => ({ value: m, label: MODULO_LABEL[m] })),
];
const OPC_TIPO: Opcion[] = [
  { value: TODOS, label: "Todos los tipos" },
  ...TIPOS.map((t) => ({ value: t, label: TIPO_LABEL[t] })),
];

/** Urgentes abiertos arriba (§3.3); después, lo más nuevo primero. */
const rango = (s: SugerenciaListItem) =>
  s.prioridad === "urgente" && esAbierto(s.estado) ? 0 : 1;

export function SugerenciasList({ sugerencias }: { sugerencias: SugerenciaListItem[] }) {
  const [q, setQ] = useState("");
  const [estado, setEstado] = useState(ABIERTOS);
  const [modulo, setModulo] = useState(TODOS);
  const [tipo, setTipo] = useState(TODOS);

  const filtradas = useMemo(() => {
    const t = q.trim().toLowerCase();
    return sugerencias
      .filter((s) => {
        if (estado === ABIERTOS ? !esAbierto(s.estado) : estado !== TODOS && s.estado !== estado) {
          return false;
        }
        if (modulo !== TODOS && s.modulo !== modulo) return false;
        if (tipo !== TODOS && s.tipo !== tipo) return false;
        if (t) {
          const txt = `#${s.numero} ${s.titulo} ${s.descripcion}`.toLowerCase();
          if (!txt.includes(t)) return false;
        }
        return true;
      })
      .sort((a, b) => rango(a) - rango(b));
  }, [q, estado, modulo, tipo, sugerencias]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Buscar en título y descripción…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <Filtro label="Estado" value={estado} onChange={setEstado} opciones={OPC_ESTADO} />
        <Filtro label="Módulo" value={modulo} onChange={setModulo} opciones={OPC_MODULO} />
        <Filtro label="Tipo" value={tipo} onChange={setTipo} opciones={OPC_TIPO} />
        <span className="ml-auto text-xs text-muted-foreground">
          {filtradas.length} de {sugerencias.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24">Fecha</TableHead>
              <TableHead>Usuario</TableHead>
              <TableHead>Módulo</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead className="min-w-64">Título / descripción</TableHead>
              <TableHead>Prioridad</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead className="min-w-56">Respuesta</TableHead>
              <TableHead className="text-center">Archivos</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtradas.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                  {sugerencias.length === 0
                    ? "Todavía no hay reportes. Cargá el primero con Nueva sugerencia."
                    : "Sin resultados con estos filtros."}
                </TableCell>
              </TableRow>
            ) : (
              filtradas.map((s) => {
                const urgente = s.prioridad === "urgente" && esAbierto(s.estado);
                return (
                  <TableRow
                    key={s.id}
                    className={cn(urgente && "bg-destructive/5 hover:bg-destructive/10")}
                  >
                    <TableCell className="align-top text-xs whitespace-nowrap">
                      {fmtDate(s.createdAt)}
                    </TableCell>
                    <TableCell className="align-top text-xs">{s.creadoPorNombre ?? "—"}</TableCell>
                    <TableCell className="align-top text-xs">
                      {MODULO_LABEL[s.modulo as Modulo] ?? s.modulo}
                    </TableCell>
                    <TableCell className="align-top text-xs whitespace-nowrap">
                      {TIPO_LABEL[s.tipo as Tipo] ?? s.tipo}
                    </TableCell>
                    <TableCell className="max-w-md align-top whitespace-normal">
                      <Link
                        href={`/sugerencias/${s.id}`}
                        prefetch={false}
                        className={cn(
                          "font-medium hover:underline",
                          urgente && "text-destructive",
                        )}
                      >
                        {s.novedad ? (
                          <span
                            className="mr-1.5 inline-block size-2 rounded-full bg-primary align-middle"
                            title="Tiene novedades"
                          />
                        ) : null}
                        <span className="text-muted-foreground">#{s.numero}</span> {s.titulo}
                      </Link>
                      {s.descripcion ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground">
                          {s.descripcion}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="align-top">
                      <PrioridadBadge prioridad={s.prioridad} />
                    </TableCell>
                    <TableCell className="align-top">
                      <EstadoBadge estado={s.estado} />
                    </TableCell>
                    <TableCell className="max-w-xs align-top text-xs whitespace-normal">
                      {s.ultimoComentario ? (
                        <>
                          <p className="line-clamp-2">{s.ultimoComentario.texto}</p>
                          <p className="text-muted-foreground">
                            {s.ultimoComentario.autor ?? "—"} ·{" "}
                            {fmtDate(new Date(s.ultimoComentario.fecha))}
                          </p>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-center align-top text-xs">
                      {s.archivos > 0 ? (
                        <span className="inline-flex items-center gap-1">
                          <PaperclipIcon className="size-3" />
                          {s.archivos}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
