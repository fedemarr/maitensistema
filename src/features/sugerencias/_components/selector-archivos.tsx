"use client";

import { PaperclipIcon, XIcon } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import { ACCEPT_ARCHIVOS, fmtTamano, validarArchivo } from "../schema";

/** Elegir varios archivos (valida tipo y 10 MB antes de aceptarlos). */
export function SelectorArchivos({
  files,
  onChange,
  disabled,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  function agregar(lista: FileList | null) {
    if (!lista) return;
    const nuevos: File[] = [];
    for (const f of Array.from(lista)) {
      const err = validarArchivo({ nombre: f.name, tamano: f.size });
      if (err) toast.error(err);
      else nuevos.push(f);
    }
    onChange([...files, ...nuevos]);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT_ARCHIVOS}
        className="hidden"
        onChange={(e) => agregar(e.target.files)}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        <PaperclipIcon className="size-3.5" />
        Adjuntar archivos
      </Button>
      <p className="text-xs text-muted-foreground">
        Markdown, Word, Excel, PDF, CSV, HTML o imágenes. Máx. 10 MB cada uno.
      </p>
      {files.length > 0 ? (
        <ul className="space-y-1">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${i}`}
              className="flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs"
            >
              <span className="truncate">{f.name}</span>
              <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                {fmtTamano(f.size)}
                <button
                  type="button"
                  disabled={disabled}
                  className="rounded p-0.5 hover:bg-muted"
                  onClick={() => onChange(files.filter((_, j) => j !== i))}
                  aria-label={`Quitar ${f.name}`}
                >
                  <XIcon className="size-3" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
