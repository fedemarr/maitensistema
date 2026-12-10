"use client";

import { useRouter } from "next/navigation";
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
} from "@/components/ui/dialog";
import { reenviarFactura } from "@/features/afip/actions";
import { toggleClienteActivo } from "@/features/clientes/actions";
import { CAMPO_LABEL } from "@/features/clientes/schema";
import { fmtDateHora, fmtMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Desactivar / Reactivar (D-31). Con saldo en cta. cte. avisa, pero deja. */
export function ClienteAcciones({
  id,
  activo,
  saldo,
}: {
  id: string;
  activo: boolean;
  saldo: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmar, setConfirmar] = useState(false);

  function ejecutar() {
    startTransition(async () => {
      const res = await toggleClienteActivo(id, !activo);
      setConfirmar(false);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        activo
          ? 'Cliente desactivado. No se borra nada: queda en el historial y en la lista con "Mostrar inactivos".'
          : "Cliente reactivado.",
      );
      router.refresh();
    });
  }

  return (
    <>
      <Button
        variant="outline"
        disabled={pending}
        onClick={() => (activo && saldo > 0 ? setConfirmar(true) : ejecutar())}
      >
        {activo ? "Desactivar" : "Reactivar"}
      </Button>
      <Dialog open={confirmar} onOpenChange={setConfirmar}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>¿Desactivar igual?</DialogTitle>
            <DialogDescription>
              Este cliente tiene saldo en cuenta corriente ({fmtMoney(saldo)}). Desactivarlo lo
              saca de los desplegables y de la lista, pero el saldo sigue vigente.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmar(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button onClick={ejecutar} disabled={pending}>
              Desactivar igual
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export type Dato = { label: string; value: string | null };

/** Datos en tres solapas: Identificación y fiscal · Contacto · Comercial. */
export function SolapasDatos({
  solapas,
}: {
  solapas: { key: string; label: string; datos: Dato[] }[];
}) {
  const [actual, setActual] = useState(solapas[0]?.key);
  const sol = solapas.find((s) => s.key === actual) ?? solapas[0];
  return (
    <div className="space-y-3">
      <div className="flex gap-1 border-b">
        {solapas.map((s) => (
          <button
            key={s.key}
            onClick={() => setActual(s.key)}
            className={cn(
              "-mb-px border-b-2 px-3 py-1.5 text-sm",
              s.key === sol.key
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      <dl className="grid gap-3 sm:grid-cols-2">
        {sol.datos.map((d) => (
          <div key={d.label}>
            <dt className="text-xs font-medium uppercase text-muted-foreground">{d.label}</dt>
            <dd className={cn("text-sm whitespace-pre-wrap", !d.value && "text-muted-foreground")}>
              {d.value || "—"}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

type Cambio = {
  id: string;
  campo: string;
  valorAnterior: string | null;
  valorNuevo: string | null;
  fecha: Date;
  usuario: string | null;
};

const valor = (campo: string, v: string | null) =>
  campo === "activo" ? (v === "true" ? "Activo" : v === "false" ? "Inactivo" : v) : v;

/** "Creado por · última modificación"; al tocarlo, el historial campo por campo (§5.3). */
export function Auditoria({ texto, cambios }: { texto: string; cambios: Cambio[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="text-left text-xs text-muted-foreground underline-offset-2 hover:underline"
        onClick={() => setOpen(true)}
      >
        {texto}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Historial de cambios</DialogTitle>
          </DialogHeader>
          {cambios.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sin cambios registrados (el historial arranca con la adenda v1.4).
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {cambios.map((c) => (
                <li key={c.id} className="py-2">
                  <p className="text-xs text-muted-foreground">
                    {fmtDateHora(c.fecha)} · {c.usuario ?? "—"}
                  </p>
                  {c.campo === "alta" ? (
                    <p>Alta del cliente</p>
                  ) : (
                    <p>
                      <b>{CAMPO_LABEL[c.campo] ?? c.campo}</b>:{" "}
                      <span className="text-muted-foreground line-through">
                        {valor(c.campo, c.valorAnterior) ?? "(vacío)"}
                      </span>{" "}
                      → {valor(c.campo, c.valorNuevo) ?? "(vacío)"}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** "Reenviar" del bloque Comprobantes: siempre disponible. */
export function Reenviar({ facturaId, editable }: { facturaId: string; editable: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (!editable) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-7 text-xs"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const res = await reenviarFactura(facturaId);
          if (res.ok) toast.success("Comprobante enviado.");
          else toast.error(res.error);
          router.refresh();
        })
      }
    >
      {pending ? "Enviando…" : "Reenviar"}
    </Button>
  );
}
