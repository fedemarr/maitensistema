import Link from "next/link";

import { Button } from "@/components/ui/button";
import { puntoVentaSistema } from "@/features/afip/lib/estado";
import { listMovimientos } from "@/features/movimientos/queries";
import { puedeEscribir, requireUser } from "@/lib/auth";

import { MovimientosHistorial, type FiltroRapido } from "./_components/movimientos-historial";

export const metadata = { title: "Movimientos — Maitén" };

const RAPIDOS: FiltroRapido[] = ["todos", "pendientes", "facturadas", "sin"];

export default async function MovimientosPage({
  searchParams,
}: {
  /** `?fact=pendientes` — el contador de Inicio lleva a la lista ya filtrada (adenda v1.5 §3.5). */
  searchParams: Promise<{ fact?: string }>;
}) {
  const [user, rows, sp] = await Promise.all([requireUser(), listMovimientos(), searchParams]);
  const filtroInicial = RAPIDOS.includes(sp.fact as FiltroRapido) ? (sp.fact as FiltroRapido) : "todos";

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Movimientos</h1>
          <p className="text-sm text-muted-foreground">
            Salidas de producto terminado y ajustes. El tipo define el impacto en
            el reporte.
          </p>
        </div>
        {puedeEscribir(user.rol) ? (
          <Button render={<Link href="/movimientos/nuevo" />}>
            Nuevo movimiento
          </Button>
        ) : null}
      </div>

      {rows.length >= 500 ? (
        <p className="text-xs text-muted-foreground">
          Mostrando los 500 movimientos más recientes. Para históricos completos,
          usá Reportes.
        </p>
      ) : null}

      <MovimientosHistorial
        key={filtroInicial}
        rows={rows}
        puedeEscribir={puedeEscribir(user.rol)}
        puntoVentaSistema={puntoVentaSistema()}
        filtroInicial={filtroInicial}
      />
    </div>
  );
}
