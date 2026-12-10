"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { registrarCobro } from "@/features/cc/actions";
import type { CcMovimientoRow } from "@/features/cc/queries";
import { MEDIOS_PAGO_CC, ORIGEN_CC_LABEL } from "@/features/cc/schema";
import { MEDIO_PAGO_LABEL } from "@/features/movimientos/schema";
import { fmtDate, fmtMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

function hoy() {
  return new Date().toISOString().slice(0, 10);
}

type FilaCc = CcMovimientoRow & { vence: string | null; vencido: boolean };

export function CcCliente({
  clienteId,
  saldo,
  vencido,
  condicionPago,
  plazoDias,
  historial,
  editable,
}: {
  clienteId: string;
  saldo: number;
  vencido: number;
  condicionPago: string;
  plazoDias: number | null;
  historial: FilaCc[];
  editable: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [monto, setMonto] = useState("");
  const [medioPago, setMedioPago] =
    useState<(typeof MEDIOS_PAGO_CC)[number]>("efectivo");
  const [concepto, setConcepto] = useState("");
  const [pending, startTransition] = useTransition();

  function onCobrar() {
    startTransition(async () => {
      const res = await registrarCobro({
        clienteId,
        fecha: hoy(),
        monto: Number(monto || 0),
        medioPago,
        concepto: concepto || null,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Cobro registrado.");
      setOpen(false);
      setMonto("");
      setConcepto("");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <div>
          <CardTitle className="text-base">Cuenta corriente</CardTitle>
          <p className="text-xs text-muted-foreground">
            importes con IVA (lo que el cliente paga) · los KPIs de ingresos son
            netos: la diferencia es el IVA
          </p>
        </div>
        {editable ? (
          <Button
            size="sm"
            onClick={() =>
              router.push(
                `/tesoreria?vista=cobranzas&accion=recibo&tercero=${clienteId}`,
              )
            }
          >
            Registrar cobro
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="text-2xl font-bold tabular-nums">
            {fmtMoney(Math.abs(saldo))}
          </span>
          {saldo > 0 ? (
            vencido > 0 ? (
              <Badge variant="destructive">Vencido {fmtMoney(vencido)}</Badge>
            ) : (
              <Badge
                variant="secondary"
                className="bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
              >
                Nos debe · dentro del plazo
              </Badge>
            )
          ) : saldo < 0 ? (
            <Badge variant="secondary">A favor del cliente</Badge>
          ) : (
            <Badge variant="outline">Al día</Badge>
          )}
          {condicionPago !== "cta_cte" && saldo > 0 ? (
            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
              ⚠ Cliente de contado con saldo: revisar
            </span>
          ) : null}
        </div>

        {historial.length ? (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Concepto</TableHead>
                  <TableHead>Origen</TableHead>
                  <TableHead>Vence</TableHead>
                  <TableHead className="text-right">Debe</TableHead>
                  <TableHead className="text-right">Haber</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {historial.map((h) => (
                  <TableRow key={h.id}>
                    <TableCell>{fmtDate(h.fecha)}</TableCell>
                    <TableCell className="font-medium">{h.concepto}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">
                        {ORIGEN_CC_LABEL[h.origen]}
                      </Badge>
                    </TableCell>
                    <TableCell
                      className={cn(
                        "whitespace-nowrap",
                        h.vencido && "font-medium text-destructive",
                      )}
                    >
                      {Number(h.debe) && h.vence ? fmtDate(h.vence) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(h.debe) ? fmtMoney(h.debe) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {Number(h.haber) ? fmtMoney(h.haber) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              &quot;Vence&quot; = fecha de la venta + plazo de la condición de
              pago (
              {condicionPago === "cta_cte"
                ? `${plazoDias ?? 0} días`
                : "contado: vence en el día"}
              ). Una venta a crédito a un cliente de contado igual se registra:
              el sistema avisa, no bloquea.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Sin movimientos de cuenta corriente.
          </p>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Registrar cobro</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label className="text-xs">Monto *</Label>
              <Input
                type="number"
                step="any"
                value={monto}
                onChange={(e) => setMonto(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-xs">Medio de pago *</Label>
              <Select
                items={MEDIOS_PAGO_CC.map((m) => ({
                  label: MEDIO_PAGO_LABEL[m],
                  value: m,
                }))}
                value={medioPago}
                onValueChange={(v) =>
                  setMedioPago(
                    (v as (typeof MEDIOS_PAGO_CC)[number]) ?? "efectivo",
                  )
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MEDIOS_PAGO_CC.map((m) => (
                    <SelectItem key={m} value={m}>
                      {MEDIO_PAGO_LABEL[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label className="text-xs">Concepto (opcional)</Label>
              <Input
                value={concepto}
                onChange={(e) => setConcepto(e.target.value)}
                placeholder="Cobro"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={onCobrar} disabled={pending || !monto}>
              {pending ? "Guardando…" : "Registrar cobro"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
