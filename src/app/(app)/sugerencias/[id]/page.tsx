import { ArrowRightIcon, DownloadIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { marcarVisto } from "@/features/sugerencias/lib/server";
import { getSugerencia } from "@/features/sugerencias/queries";
import {
  ESTADO_LABEL,
  MODULO_LABEL,
  PRIORIDAD_LABEL,
  TIPO_LABEL,
  fmtTamano,
  type Estado,
  type Modulo,
  type Prioridad,
  type Tipo,
} from "@/features/sugerencias/schema";
import { requireUser } from "@/lib/auth";
import { fmtDate, fmtDateHora } from "@/lib/format";

import { EstadoBadge, PrioridadBadge } from "../_components/badges";
import { AdjuntarMas, Comentar, Gestion, Reabrir } from "./_acciones";

export const metadata = { title: "Reporte — Maitén" };

export default async function SugerenciaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const s = await getSugerencia(id);
  if (!s) notFound();

  // Abrirlo apaga la campanita; no hace falta esperar la escritura.
  after(() => marcarVisto(s.id, user.id));

  const esAdmin = user.rol === "admin";
  const puedeReabrir = s.estado === "resuelto" && (s.creadoPor === user.id || esAdmin);

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <Link href="/sugerencias" className="text-sm text-muted-foreground hover:underline">
          ← Reportes y sugerencias
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">
          <span className="text-muted-foreground">#{s.numero}</span> {s.titulo}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <EstadoBadge estado={s.estado} />
          <PrioridadBadge prioridad={s.prioridad} />
          <Badge variant="outline">{TIPO_LABEL[s.tipo as Tipo] ?? s.tipo}</Badge>
          <Badge variant="outline">{MODULO_LABEL[s.modulo as Modulo] ?? s.modulo}</Badge>
          <span>
            Cargado por {s.creadoPorNombre ?? "—"} el {fmtDateHora(s.createdAt)}
          </span>
        </div>
      </div>

      {s.estado === "resuelto" && s.resueltoEn ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/40">
          <p className="font-medium">Resuelto el {fmtDate(s.resueltoEn)}</p>
          {s.resueltoNota ? (
            <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{s.resueltoNota}</p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Descripción</CardTitle>
            </CardHeader>
            <CardContent>
              {s.descripcion ? (
                <p className="text-sm whitespace-pre-wrap">{s.descripcion}</p>
              ) : (
                <p className="text-sm text-muted-foreground">Sin descripción.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Conversación</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {s.comentarios.length === 0 ? (
                <p className="text-sm text-muted-foreground">Todavía nadie respondió.</p>
              ) : (
                <ol className="space-y-3">
                  {s.comentarios.map((c) => (
                    <li key={c.id} className="rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">{c.autor ?? "—"}</span>
                        <span>{fmtDateHora(c.createdAt)}</span>
                        {c.estadoNuevo ? (
                          <span className="inline-flex items-center gap-1">
                            · {ESTADO_LABEL[c.estadoAnterior as Estado] ?? c.estadoAnterior}
                            <ArrowRightIcon className="size-3" />
                            <b className="text-foreground">
                              {ESTADO_LABEL[c.estadoNuevo as Estado] ?? c.estadoNuevo}
                            </b>
                          </span>
                        ) : null}
                        {c.prioridadNueva ? (
                          <span className="inline-flex items-center gap-1">
                            · Prioridad{" "}
                            {PRIORIDAD_LABEL[c.prioridadAnterior as Prioridad] ?? c.prioridadAnterior}
                            <ArrowRightIcon className="size-3" />
                            <b className="text-foreground">
                              {PRIORIDAD_LABEL[c.prioridadNueva as Prioridad] ?? c.prioridadNueva}
                            </b>
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-sm whitespace-pre-wrap">{c.texto}</p>
                    </li>
                  ))}
                </ol>
              )}
              <Comentar id={s.id} />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          {esAdmin ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Estado y prioridad</CardTitle>
              </CardHeader>
              <CardContent>
                <Gestion id={s.id} estado={s.estado as Estado} prioridad={s.prioridad as Prioridad} />
              </CardContent>
            </Card>
          ) : null}

          {puedeReabrir ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">¿Sigue pasando?</CardTitle>
              </CardHeader>
              <CardContent>
                <Reabrir id={s.id} />
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Archivos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {s.archivos.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin archivos.</p>
              ) : (
                <ul className="space-y-1.5">
                  {s.archivos.map((a) => (
                    <li key={a.id}>
                      <a
                        href={`/api/sugerencias/archivos/${a.id}`}
                        className="flex items-start gap-2 rounded-md border px-2 py-1.5 text-xs hover:bg-muted"
                      >
                        <DownloadIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{a.nombre}</span>
                          <span className="text-muted-foreground">
                            {fmtTamano(a.tamano)} · {a.subidoPor ?? "—"} · {fmtDate(a.createdAt)}
                          </span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              <AdjuntarMas id={s.id} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
