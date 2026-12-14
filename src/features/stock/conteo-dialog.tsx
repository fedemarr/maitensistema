"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Elegir, Tarjeta } from "@/components/gestion/primitives";
import { fmtDate, fmtMoney } from "@/lib/format";
import type { StockProducto, ConteoVista } from "./queries";
import type { motivosAjuste } from "@/db/schema";
import type { LineasInput } from "./schema";
import * as actions from "./actions";

export function ConteoDialog({
  conteo: c,
  productos: ps,
  motivos,
  cerrar,
}: {
  conteo: ConteoVista;
  productos: StockProducto[];
  motivos: (typeof motivosAjuste.$inferSelect)[];
  cerrar: () => void;
}) {
  const [edicion, setEdicion] = useState<LineasInput>(
      c.lineas.map((l) => ({
        id: l.id,
        contado: l.contado,
        motivoId: l.motivoId,
        nota: l.nota ?? "",
      })),
    ),
    [preview, setPreview] = useState(false),
    [pending, start] = useTransition();
  const diferencias = c.lineas.flatMap((l) => {
    const e = edicion.find((e) => e.id === l.id);
    return e && e.contado !== null
      ? [
          {
            ...l,
            ...e,
            dif:
              c.tipo === "APERTURA"
                ? (l.diferencia ?? 0)
                : e.contado - l.segunSistema,
          },
        ]
      : [];
  });
  const cambios = diferencias.filter((l) => l.dif !== 0),
    impacto = cambios.reduce((a, l) => a + l.dif * Number(l.ppp), 0);
  const consignacion =
    c.tipo === "BAJA_VENCIMIENTO" && c.retirarConsignacion
      ? ps
          .flatMap((p) =>
            p.lotes
              .filter((l) =>
                c.lineas.some(
                  (x) => x.loteId === l.id && x.productoId === p.id,
                ),
              )
              .map((l) => ({
                u: l.enConsignacion,
                v: l.enConsignacion * p.ppp,
              })),
          )
          .reduce((a, l) => ({ u: a.u + l.u, v: a.v + l.v }), { u: 0, v: 0 })
      : { u: 0, v: 0 };
  const apertura = c.tipo === "APERTURA";
  function cambiar(id: string, v: Partial<LineasInput[number]>) {
    setEdicion((ls) => ls.map((l) => (l.id === id ? { ...l, ...v } : l)));
  }
  function run(
    fn: () => Promise<{ ok: boolean; error?: string }>,
    done: () => void,
  ) {
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) {
          toast.error(r.error ?? "No se pudo guardar.");
          return;
        }
        done();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "No se pudo guardar.");
      }
    });
  }
  return (
    <Dialog open onOpenChange={(v) => !v && !pending && cerrar()}>
      <DialogContent className="max-h-[92vh] w-[96vw] max-w-[1300px] overflow-auto sm:max-w-[1300px]">
        <DialogHeader>
          <DialogTitle>
            {apertura
              ? "Apertura de stock"
              : c.tipo === "BAJA_VENCIMIENTO"
                ? "Baja por vencimiento"
                : "Conteo de depósito"}{" "}
            · {preview ? "Confirmación" : "Planilla"}
          </DialogTitle>
          <DialogDescription>
            {fmtDate(c.fecha)} · cuenta {c.usuario}. Dejá vacío lo que no
            contaste. Motivo obligatorio si hay diferencia.
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-auto">
          <table className="w-full min-w-[900px] text-left text-sm [&_th]:p-2 [&_td]:p-2 [&_tr]:border-b">
            <thead>
              <tr>
                {[
                  "Producto / lote",
                  "Vence",
                  "Sistema",
                  "Contado / baja (u)",
                  "Diferencia",
                  "Motivo",
                  "Nota",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {c.lineas.map((l) => {
                const e = edicion.find((e) => e.id === l.id)!;
                const d =
                  e.contado === null
                    ? null
                    : apertura
                      ? (l.diferencia ?? 0)
                      : e.contado - l.segunSistema;
                return (
                  <tr
                    key={l.id}
                    className={
                      d && d < 0 ? "bg-red-50" : d ? "bg-amber-50" : ""
                    }
                  >
                    <td>
                      {l.producto}
                      <small className="block">{l.lote}</small>
                    </td>
                    <td>
                      {fmtDate(
                        ps
                          .find((p) => p.id === l.productoId)
                          ?.lotes.find((x) => x.id === l.loteId)?.vencimiento,
                      )}
                    </td>
                    <td>{l.segunSistema}</td>
                    <td>
                      <Input
                        aria-label={`Contado ${l.producto} ${l.lote}`}
                        className="w-24"
                        type="number"
                        min={0}
                        disabled={preview || apertura}
                        value={
                          c.tipo === "BAJA_VENCIMIENTO"
                            ? l.segunSistema - (e.contado ?? 0)
                            : (e.contado ?? "")
                        }
                        onChange={(ev) =>
                          cambiar(l.id, {
                            contado:
                              ev.target.value === ""
                                ? null
                                : c.tipo === "BAJA_VENCIMIENTO"
                                  ? l.segunSistema - Number(ev.target.value)
                                  : Number(ev.target.value),
                          })
                        }
                      />
                    </td>
                    <td>{d === null ? "—" : d}</td>
                    <td>
                      <Elegir
                        aria-label={`Motivo ${l.producto} ${l.lote}`}
                        disabled={
                          preview || c.tipo === "BAJA_VENCIMIENTO" || apertura
                        }
                        value={e.motivoId ?? ""}
                        onChange={(ev) =>
                          cambiar(l.id, { motivoId: ev.target.value || null })
                        }
                      >
                        <option value="">Elegir motivo</option>
                        {motivos
                          .filter(
                            (m) => m.activo && m.tratamiento !== "APERTURA",
                          )
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.nombre}
                            </option>
                          ))}
                      </Elegir>
                    </td>
                    <td>
                      <Input
                        aria-label={`Nota ${l.producto} ${l.lote}`}
                        disabled={preview}
                        value={e.nota}
                        onChange={(ev) =>
                          cambiar(l.id, { nota: ev.target.value })
                        }
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {apertura ? (
          <p className="text-sm">
            La diferencia se obtiene del historial; la apertura no cambia el
            stock del lote. Nota obligatoria con fecha de corte y respaldo. Se
            coordina con la apertura contable.
          </p>
        ) : (
          <Tarjeta>
            {diferencias.length} lotes contados · {cambios.length} con
            diferencia · faltante{" "}
            {cambios.reduce((a, l) => a + Math.max(0, -l.dif), 0) +
              consignacion.u}{" "}
            u · sobrante {cambios.reduce((a, l) => a + Math.max(0, l.dif), 0)} u
            · impacto {fmtMoney(impacto - consignacion.v)}
            {consignacion.u > 0 && (
              <p className="text-sm">
                Incluye retiro y baja de {consignacion.u} u en clientes.
              </p>
            )}
          </Tarjeta>
        )}
        {preview && (
          <Tarjeta>
            <h3 className="font-semibold">Asiento a PPP</h3>
            <div className="mt-2 space-y-1 text-sm">
              {cambios.map((l) => (
                <p key={l.id}>
                  {l.producto} / {l.lote}: {l.dif} u ·{" "}
                  {fmtMoney(Math.abs(l.dif) * Number(l.ppp))} · Debe{" "}
                  {l.dif < 0 ? "5.1.8 Faltantes y bajas" : "1.1.3 Mercadería"} /
                  Haber{" "}
                  {l.dif < 0
                    ? "1.1.3 Mercadería"
                    : apertura
                      ? "3.1.1 Capital"
                      : "4.2.2 Sobrantes"}
                </p>
              ))}
              {apertura && (
                <p>
                  Debe 1.1.3 Mercadería / Haber 3.1.1 Capital, por el saldo
                  inicial sin movimientos.
                </p>
              )}
              {consignacion.u > 0 && (
                <p>
                  Retiro de clientes: Debe 1.1.3 / Haber 1.1.5 por{" "}
                  {fmtMoney(consignacion.v)}, seguido de baja por el mismo
                  importe.
                </p>
              )}
              <p className="pt-2 font-medium">
                Un asiento por conteo; sin diferencias no genera asiento. Una
                vez confirmado se corrige con otro conteo.
              </p>
            </div>
          </Tarjeta>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => run(() => actions.descartar(c.id), cerrar)}
          >
            Descartar borrador
          </Button>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() =>
              run(() => actions.guardarBorrador(c.id, edicion), cerrar)
            }
          >
            Guardar borrador
          </Button>
          {preview ? (
            <>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() => setPreview(false)}
              >
                Volver
              </Button>
              <Button
                disabled={pending}
                onClick={() =>
                  run(
                    () => actions.confirmar(c.id),
                    () => {
                      toast.success("Conteo confirmado.");
                      cerrar();
                    },
                  )
                }
              >
                Confirmar conteo y asiento
              </Button>
            </>
          ) : (
            <Button
              disabled={pending}
              onClick={() =>
                run(
                  () => actions.guardarBorrador(c.id, edicion),
                  () => setPreview(true),
                )
              }
            >
              Revisar y confirmar
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
