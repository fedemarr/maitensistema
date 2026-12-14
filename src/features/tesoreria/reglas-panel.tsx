"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Campo, Elegir, Grid } from "@/components/gestion/primitives";
import { MoneyInput } from "@/components/gestion/money-input";
import { guardarRegla } from "./actions";
import type {
  reglasConciliacion,
  planCuentas,
  cuentasTesoreria,
} from "@/db/schema";
export function ReglasPanel({
  reglas,
  plan,
  cuentas,
  editable,
}: {
  reglas: (typeof reglasConciliacion.$inferSelect)[];
  plan: (typeof planCuentas.$inferSelect)[];
  cuentas: (typeof cuentasTesoreria.$inferSelect)[];
  editable: boolean;
}) {
  const router = useRouter(),
    [pending, start] = useTransition(),
    [f, setF] = useState<Parameters<typeof guardarRegla>[0]>({
      codigo: "",
      patron: "",
      cuentaContableId: "",
      tope: 50000,
      automatica: false,
      activa: true,
    });
  function save() {
    start(async () => {
      const r = await guardarRegla(f);
      if (!r.ok) toast.error(r.error);
      else {
        toast.success("Regla guardada.");
        router.refresh();
      }
    });
  }
  return (
    <div className="space-y-5">
      <Link href="/tesoreria?vista=banco" className="text-sm text-muted-foreground hover:underline">
        ← Tesorería · Banco y conciliación
      </Link>
      <h1 className="text-2xl font-semibold">Reglas de conciliación</h1>
      <p className="text-sm text-muted-foreground">
        Código primero; texto después. Solo los códigos automáticos dentro del
        tope se registran al importar.
      </p>
      {editable && (
        <div className="grid gap-3 rounded-xl border bg-card p-5 sm:grid-cols-3">
          <Campo label="Código">
            <Input
              value={f.codigo}
              onChange={(e) => setF({ ...f, codigo: e.target.value })}
            />
          </Campo>
          <Campo label="Texto contiene">
            <Input
              value={f.patron}
              onChange={(e) => setF({ ...f, patron: e.target.value })}
            />
          </Campo>
          <Campo label="Cuenta contable">
            <Elegir
              value={f.cuentaContableId}
              onChange={(e) => setF({ ...f, cuentaContableId: e.target.value })}
            >
              <option value="">Elegir…</option>
              {plan.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.codigo} · {p.nombre}
                </option>
              ))}
            </Elegir>
          </Campo>
          <Campo label="Cuenta de tesorería">
            <Elegir
              value={f.cuentaId ?? ""}
              onChange={(e) =>
                setF({ ...f, cuentaId: e.target.value || undefined })
              }
            >
              <option value="">Todas</option>
              {cuentas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </Elegir>
          </Campo>
          <Campo label="Tope automático">
            <MoneyInput
              value={f.tope}
              onChange={(n) => setF({ ...f, tope: n })}
            />
          </Campo>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.automatica}
              onChange={(e) => setF({ ...f, automatica: e.target.checked })}
            />
            Automática por código
          </label>
          <Button disabled={pending} onClick={save}>
            {f.id ? "Guardar cambios" : "Crear regla"}
          </Button>
        </div>
      )}
      <Grid
        rows={reglas}
        columns={[
          { title: "Código / texto", value: (r) => r.codigo || r.patron || "" },
          {
            title: "Cuenta",
            value: (r) =>
              plan.find((p) => p.id === r.cuentaContableId)?.nombre ?? "",
          },
          { title: "Tope", value: (r) => Number(r.tope) },
          { title: "Usos", value: (r) => r.usos },
          {
            title: "Última vez",
            value: (r) => r.ultimaVez?.toLocaleDateString("es-AR") ?? "—",
          },
          { title: "Estado", value: (r) => (r.activa ? "Activa" : "Inactiva") },
          {
            title: "Acciones",
            value: () => "",
            render: (r) =>
              editable && (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() =>
                      setF({
                        id: r.id,
                        codigo: r.codigo ?? undefined,
                        patron: r.patron ?? undefined,
                        cuentaContableId: r.cuentaContableId,
                        cuentaId: r.cuentaId ?? undefined,
                        tope: Number(r.tope),
                        automatica: r.automatica,
                        activa: r.activa,
                      })
                    }
                  >
                    Editar
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() =>
                      start(async () => {
                        await guardarRegla({
                          id: r.id,
                          codigo: r.codigo ?? undefined,
                          patron: r.patron ?? undefined,
                          cuentaContableId: r.cuentaContableId,
                          tope: Number(r.tope),
                          automatica: r.automatica,
                          activa: !r.activa,
                        });
                        router.refresh();
                      })
                    }
                  >
                    {r.activa ? "Desactivar" : "Activar"}
                  </Button>
                </div>
              ),
          },
        ]}
      />
    </div>
  );
}
