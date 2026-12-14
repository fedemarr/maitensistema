"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Campo, Elegir, Tarjeta } from "@/components/gestion/primitives";
import type { StockProducto, configStock } from "./queries";
import type { motivosAjuste } from "@/db/schema";
import * as actions from "./actions";
export function ConfiguracionPanel({
  productos: ps,
  config,
  motivos,
  admin,
}: {
  productos: StockProducto[];
  config: Awaited<ReturnType<typeof configStock>>;
  motivos: (typeof motivosAjuste.$inferSelect)[];
  admin: boolean;
}) {
  const [cfg, setCfg] = useState(config),
    [prods, setProds] = useState(
      ps.map((p) => ({ id: p.id, minimo: p.minimo, vida: p.vidaUtilMeses })),
    ),
    [nombre, setNombre] = useState(""),
    [pending, start] = useTransition(),
    router = useRouter();
  function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) {
          toast.error(r.error ?? "No se pudo guardar.");
          return;
        }
        toast.success("Configuración guardada.");
        setNombre("");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
      }
    });
  }
  return (
    <div className="space-y-4">
      <Tarjeta>
        <h2 className="mb-3 font-semibold">Por producto</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Confirmá la vida útil con Gina según la etiqueta. Vacío = pendiente.
          Cambiarla solo afecta los lotes nuevos.
        </p>
        <div className="space-y-3">
          {ps.map((p) => {
            const v = prods.find((x) => x.id === p.id)!;
            return (
              <div
                key={p.id}
                className="grid items-center gap-3 rounded-lg border p-3 sm:grid-cols-3"
              >
                <b className="text-sm">{p.nombre}</b>
                <Campo label="Vida útil (meses)">
                  <Input
                    type="number"
                    min={1}
                    disabled={!admin}
                    value={v.vida ?? ""}
                    onChange={(e) =>
                      setProds(
                        prods.map((x) =>
                          x.id === p.id
                            ? {
                                ...x,
                                vida:
                                  e.target.value === ""
                                    ? null
                                    : Number(e.target.value),
                              }
                            : x,
                        ),
                      )
                    }
                  />
                </Campo>
                <Campo label="Stock mínimo (u)">
                  <Input
                    type="number"
                    min={0}
                    disabled={!admin}
                    value={v.minimo}
                    onChange={(e) =>
                      setProds(
                        prods.map((x) =>
                          x.id === p.id
                            ? { ...x, minimo: Number(e.target.value) }
                            : x,
                        ),
                      )
                    }
                  />
                </Campo>
              </div>
            );
          })}
        </div>
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-3 font-semibold">Avisos y elaboración</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Próximo a vencer (días)">
            <Input
              type="number"
              disabled={!admin}
              value={cfg.umbralAmarilloDias}
              onChange={(e) =>
                setCfg({ ...cfg, umbralAmarilloDias: Number(e.target.value) })
              }
            />
          </Campo>
          <Campo label="Urgente (días)">
            <Input
              type="number"
              disabled={!admin}
              value={cfg.umbralRojoDias}
              onChange={(e) =>
                setCfg({ ...cfg, umbralRojoDias: Number(e.target.value) })
              }
            />
          </Campo>
          <Campo label="Lote vencido">
            <Elegir
              disabled={!admin}
              value={String(cfg.vencidoBloquea)}
              onChange={(e) =>
                setCfg({ ...cfg, vencidoBloquea: e.target.value === "true" })
              }
            >
              <option value="true">Bloquear salidas (recomendado)</option>
              <option value="false">Avisar y permitir salidas</option>
            </Elegir>
          </Campo>
          <Campo label="Fecha de elaboración">
            <Elegir
              disabled={!admin}
              value={cfg.elaboracionOrigen}
              onChange={(e) =>
                setCfg({ ...cfg, elaboracionOrigen: e.target.value })
              }
            >
              <option value="CIERRE_ORDEN">
                Fecha de cierre de orden (editable)
              </option>
              <option value="FABRICA">
                La que informa la fábrica (obligatoria)
              </option>
            </Elegir>
          </Campo>
        </div>
        {admin && (
          <Button
            className="mt-4"
            disabled={pending}
            onClick={() =>
              run(() =>
                actions.guardarConfiguracion(
                  {
                    ...cfg,
                    elaboracionOrigen: cfg.elaboracionOrigen as
                      "CIERRE_ORDEN" | "FABRICA",
                  },
                  prods,
                ),
              )
            }
          >
            Guardar configuración
          </Button>
        )}
      </Tarjeta>
      <Tarjeta>
        <h2 className="mb-3 font-semibold">Motivos de ajuste</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          Muestras, testers y regalos se cargan en Movimientos. Apertura y
          Vencido son motivos del sistema.
        </p>
        {motivos.map((m) => (
          <div
            key={m.id}
            className="flex flex-wrap justify-between gap-2 border-b py-2 text-sm"
          >
            <span>
              {m.nombre} · {m.tratamiento} · {m.activo ? "Activo" : "Inactivo"}
            </span>
            {admin &&
              m.nombre !== "Vencido" &&
              m.tratamiento !== "APERTURA" && (
                <button
                  className="underline"
                  onClick={() =>
                    run(() =>
                      actions.guardarMotivo({ ...m, activo: !m.activo }),
                    )
                  }
                >
                  {m.activo ? "Desactivar" : "Activar"}
                </button>
              )}
          </div>
        ))}
        {admin && (
          <div className="mt-3 flex gap-2">
            <Input
              aria-label="Nuevo motivo"
              placeholder="Nuevo motivo de faltante / sobrante"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
            />
            <Button
              disabled={pending || nombre.trim().length < 3}
              onClick={() =>
                run(() =>
                  actions.guardarMotivo({
                    nombre,
                    tratamiento: "FALTANTE_SOBRANTE",
                    activo: true,
                  }),
                )
              }
            >
              Agregar
            </Button>
          </div>
        )}
      </Tarjeta>
    </div>
  );
}
