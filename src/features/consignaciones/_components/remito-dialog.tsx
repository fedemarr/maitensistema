"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

import { enviarRemito } from "../actions";

export function RemitoDialog({
  remitoId,
  mail,
  onClose,
}: {
  remitoId: string;
  mail: string | null;
  onClose: () => void;
}) {
  const [a, setA] = useState(mail ?? "");
  const [pending, start] = useTransition();
  const url = `/api/consignaciones/remitos/${remitoId}/pdf`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94vh] sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Remito</DialogTitle>
        </DialogHeader>
        <iframe src={url} title="Remito" className="h-[62vh] w-full rounded-lg border" />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Input
            type="email"
            className="max-w-xs"
            placeholder="mail del cliente"
            value={a}
            onChange={(e) => setA(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await enviarRemito(remitoId, a);
                if (r.ok) toast.success(`Remito enviado a ${r.a}.`);
                else toast.error(r.error);
              })
            }
          >
            {pending ? "Enviando…" : "Enviar por mail"}
          </Button>
          <Button render={<a href={`${url}?descargar=1`} />}>Descargar PDF</Button>
          <Button variant="outline" onClick={onClose}>
            Cerrar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
