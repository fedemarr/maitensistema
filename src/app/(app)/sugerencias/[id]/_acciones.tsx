"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SelectorArchivos } from "@/features/sugerencias/_components/selector-archivos";
import { subirArchivos } from "@/features/sugerencias/_components/subir-archivos";
import {
  cambiarEstadoSugerencia,
  comentarSugerencia,
  reabrirSugerencia,
} from "@/features/sugerencias/actions";
import {
  ESTADO_LABEL,
  ESTADOS,
  PRIORIDAD_LABEL,
  PRIORIDADES,
  type Estado,
  type Prioridad,
} from "@/features/sugerencias/schema";

export function Comentar({ id }: { id: string }) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [pending, startTransition] = useTransition();

  function enviar() {
    startTransition(async () => {
      const res = await comentarSugerencia(id, texto);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setTexto("");
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <Textarea
        rows={3}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder="Escribí un comentario…"
      />
      <div className="flex justify-end">
        <Button size="sm" onClick={enviar} disabled={pending || !texto.trim()}>
          {pending ? "Enviando…" : "Comentar"}
        </Button>
      </div>
    </div>
  );
}

/** Solo admin: estado y prioridad, siempre con comentario (D-42). */
export function Gestion({
  id,
  estado: estadoActual,
  prioridad: prioridadActual,
}: {
  id: string;
  estado: Estado;
  prioridad: Prioridad;
}) {
  const router = useRouter();
  const [estado, setEstado] = useState<Estado>(estadoActual);
  const [prioridad, setPrioridad] = useState<Prioridad>(prioridadActual);
  const [texto, setTexto] = useState("");
  const [pending, startTransition] = useTransition();

  const cambio = estado !== estadoActual || prioridad !== prioridadActual;

  function guardar() {
    startTransition(async () => {
      const res = await cambiarEstadoSugerencia(id, { estado, prioridad, texto });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Reporte actualizado.");
      setTexto("");
      router.refresh();
    });
  }

  const placeholder =
    estado === "resuelto"
      ? "Qué cambió (ej.: subido el 12/12, ahora deja facturar a monotributistas)"
      : estado === "descartado"
        ? "Por qué no se va a hacer"
        : "Comentario (puede ser de una línea)";

  return (
    <div className="space-y-3 text-sm">
      <div className="grid gap-1.5">
        <Label className="text-xs">Estado</Label>
        <Select
          items={ESTADOS.map((e) => ({ value: e, label: ESTADO_LABEL[e] }))}
          value={estado}
          onValueChange={(v) => v && setEstado(v as Estado)}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ESTADOS.map((e) => (
              <SelectItem key={e} value={e}>
                {ESTADO_LABEL[e]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label className="text-xs">Prioridad</Label>
        <Select
          items={PRIORIDADES.map((p) => ({ value: p, label: PRIORIDAD_LABEL[p] }))}
          value={prioridad}
          onValueChange={(v) => v && setPrioridad(v as Prioridad)}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRIORIDADES.map((p) => (
              <SelectItem key={p} value={p}>
                {PRIORIDAD_LABEL[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {cambio ? (
        <>
          <div className="grid gap-1.5">
            <Label className="text-xs">Comentario *</Label>
            <Textarea
              rows={3}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={placeholder}
            />
          </div>
          <Button className="w-full" onClick={guardar} disabled={pending || !texto.trim()}>
            {pending ? "Guardando…" : "Guardar cambio"}
          </Button>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          Cambiá el estado o la prioridad; te va a pedir un comentario.
        </p>
      )}
    </div>
  );
}

/** Quien lo cargó reabre un Resuelto: vuelve a En análisis. */
export function Reabrir({ id }: { id: string }) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [pending, startTransition] = useTransition();

  if (!abierto) {
    return (
      <div className="space-y-2 text-sm">
        <p className="text-xs text-muted-foreground">
          Si el problema sigue, reabrilo: vuelve a En análisis y queda en el historial.
        </p>
        <Button variant="outline" size="sm" onClick={() => setAbierto(true)}>
          Reabrir
        </Button>
      </div>
    );
  }

  function enviar() {
    startTransition(async () => {
      const res = await reabrirSugerencia(id, texto);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Reporte reabierto.");
      setAbierto(false);
      setTexto("");
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <Textarea
        rows={3}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder="¿Qué sigue pasando?"
      />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setAbierto(false)} disabled={pending}>
          Cancelar
        </Button>
        <Button size="sm" onClick={enviar} disabled={pending || !texto.trim()}>
          {pending ? "Reabriendo…" : "Reabrir"}
        </Button>
      </div>
    </div>
  );
}

/** "+ Adjuntar más" sobre un reporte ya cargado. */
export function AdjuntarMas({ id }: { id: string }) {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [pending, startTransition] = useTransition();

  function subir() {
    startTransition(async () => {
      try {
        const n = await subirArchivos(id, files);
        toast.success(n === 1 ? "Archivo subido." : `${n} archivos subidos.`);
        setFiles([]);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "No se pudo subir.");
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <SelectorArchivos files={files} onChange={setFiles} disabled={pending} />
      {files.length > 0 ? (
        <Button size="sm" className="w-full" onClick={subir} disabled={pending}>
          {pending ? "Subiendo…" : `Subir ${files.length === 1 ? "archivo" : `${files.length} archivos`}`}
        </Button>
      ) : null}
    </div>
  );
}
