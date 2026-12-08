"use client";

import { BellIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { ESTADO_LABEL, type Estado } from "../schema";

type Novedad = {
  id: string;
  numero: number;
  titulo: string;
  estado: string;
  prioridad: string;
};

const CADA_MS = 3 * 60 * 1000;

/** Campanita de la barra superior (adenda v1.6 §3.6). Se carga aparte del
 * render de la página para no sumar un round-trip a cada navegación. */
export function Campanita() {
  const pathname = usePathname();
  const [novedades, setNovedades] = useState<Novedad[]>([]);

  const cargar = useCallback(async () => {
    try {
      const res = await fetch("/api/sugerencias/novedades", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as { novedades: Novedad[] };
      setNovedades(json.novedades);
    } catch {
      /* sin red: se reintenta en el próximo ciclo */
    }
  }, []);

  // Al navegar (p. ej. al abrir un reporte, que lo marca como visto) y cada 3 min.
  useEffect(() => {
    const t = setTimeout(cargar, 800);
    return () => clearTimeout(t);
  }, [pathname, cargar]);
  useEffect(() => {
    const i = setInterval(cargar, CADA_MS);
    return () => clearInterval(i);
  }, [cargar]);

  const n = novedades.length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" className="relative" />}
      >
        <BellIcon className="size-4" />
        {n > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white">
            {n > 9 ? "9+" : n}
          </span>
        ) : null}
        <span className="sr-only">Novedades en reportes</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>Reportes y sugerencias</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {n === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">
            No hay novedades.
          </p>
        ) : (
          novedades.map((x) => (
            <DropdownMenuItem
              key={x.id}
              render={<Link href={`/sugerencias/${x.id}`} />}
              className="flex flex-col items-start gap-0.5"
            >
              <span
                className={cn(
                  "line-clamp-1 text-sm",
                  x.prioridad === "urgente" && "text-destructive",
                )}
              >
                #{x.numero} {x.titulo}
              </span>
              <span className="text-xs text-muted-foreground">
                {ESTADO_LABEL[x.estado as Estado] ?? x.estado}
              </span>
            </DropdownMenuItem>
          ))
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href="/sugerencias" />}>
          Ver todos
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
