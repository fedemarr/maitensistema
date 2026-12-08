"use client";

import { PlusIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

import { crearSugerencia } from "../actions";
import {
  MODULO_LABEL,
  MODULOS,
  PRIORIDAD_LABEL,
  PRIORIDADES,
  TIPO_LABEL,
  TIPOS,
  moduloDesdeRuta,
  type Modulo,
  type Prioridad,
  type Tipo,
} from "../schema";
import { SelectorArchivos } from "./selector-archivos";
import { subirArchivos } from "./subir-archivos";

const items = <K extends string>(keys: readonly K[], labels: Record<K, string>) =>
  keys.map((k) => ({ value: k, label: labels[k] }));

const PRIORIDAD_AYUDA: Record<Prioridad, string> = {
  urgente: "Frena la operación: no se puede facturar, no cierra una orden.",
  normal: "Molesta o falta, pero se puede seguir trabajando.",
  cuando_se_pueda: "Mejora o idea para más adelante.",
};

/** Botón "+ Nueva sugerencia" de la barra superior (adenda v1.6 §2). */
export function NuevaSugerenciaDialog() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const [tipo, setTipo] = useState<Tipo>("bug");
  const [modulo, setModulo] = useState<Modulo>("general");
  const [prioridad, setPrioridad] = useState<Prioridad>("normal");
  const [titulo, setTitulo] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [files, setFiles] = useState<File[]>([]);

  function abrir(o: boolean) {
    if (o) {
      // Arranca en el módulo de la pantalla donde está parada.
      setTipo("bug");
      setModulo(moduloDesdeRuta(pathname));
      setPrioridad("normal");
      setTitulo("");
      setDescripcion("");
      setFiles([]);
    }
    setOpen(o);
  }

  function enviar() {
    startTransition(async () => {
      const res = await crearSugerencia({ tipo, modulo, prioridad, titulo, descripcion });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (files.length > 0) {
        try {
          await subirArchivos(res.id, files);
        } catch (e) {
          toast.error(
            `Se cargó el reporte #${res.numero}, pero falló algún adjunto: ${
              e instanceof Error ? e.message : "error"
            } Podés reintentar con "Adjuntar más".`,
          );
        }
      }
      toast.success(`Reporte #${res.numero} cargado. ¡Gracias!`, {
        action: {
          label: "Ver",
          onClick: () => router.push(`/sugerencias/${res.id}`),
        },
      });
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={abrir}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <PlusIcon className="size-3.5" />
        <span className="hidden sm:inline">Nueva sugerencia</span>
        <span className="sr-only sm:hidden">Nueva sugerencia</span>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nueva sugerencia</DialogTitle>
          <DialogDescription>
            Un problema, una mejora, una idea o una duda sobre el sistema. Le
            llega a Fede y lo seguís desde Reportes y sugerencias.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label className="text-xs">Tipo</Label>
              <Select
                items={items(TIPOS, TIPO_LABEL)}
                value={tipo}
                onValueChange={(v) => v && setTipo(v as Tipo)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIPOS.map((t) => (
                    <SelectItem key={t} value={t}>
                      {TIPO_LABEL[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label className="text-xs">Módulo</Label>
              <Select
                items={items(MODULOS, MODULO_LABEL)}
                value={modulo}
                onValueChange={(v) => v && setModulo(v as Modulo)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODULOS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {MODULO_LABEL[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {tipo === "consulta" ? (
            <p className="text-xs text-muted-foreground">
              Usá Consulta si no sabés si es un error o funciona así. Fede
              responde y, si hace falta, lo pasa a Problema.
            </p>
          ) : null}

          <div className="grid gap-1.5">
            <Label className="text-xs">Prioridad</Label>
            <Select
              items={items(PRIORIDADES, PRIORIDAD_LABEL)}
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
            <p className="text-xs text-muted-foreground">{PRIORIDAD_AYUDA[prioridad]}</p>
          </div>

          <div className="grid gap-1.5">
            <Label className="text-xs">Título *</Label>
            <Input
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              placeholder="Ej.: No me deja facturar a un monotributista"
              maxLength={160}
            />
          </div>

          <div className="grid gap-1.5">
            <Label className="text-xs">Descripción</Label>
            <Textarea
              rows={5}
              value={descripcion}
              onChange={(e) => setDescripcion(e.target.value)}
              placeholder="Qué hiciste, qué esperabas y qué pasó. Si hay un mensaje de error, copialo o adjuntá una captura."
            />
          </div>

          <SelectorArchivos files={files} onChange={setFiles} disabled={pending} />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancelar
          </Button>
          <Button onClick={enviar} disabled={pending || titulo.trim().length < 3}>
            {pending ? "Enviando…" : "Enviar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
