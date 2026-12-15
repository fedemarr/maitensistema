import { db } from "@/db";
import { conteosStock } from "@/db/schema";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";

import { puntoVentaSistema } from "@/features/afip/lib/estado";
import {
  configConsignacion,
  consignadoPorClienteProducto,
} from "@/features/consignaciones/queries";
import { listLotes } from "@/features/insumos/queries";
import {
  listClientesActivos,
  listProductosVenta,
  movimientoDetalle,
} from "@/features/movimientos/queries";
import { preciosVigentes } from "@/features/precios/queries";
import { prospectosParaMovimientos } from "@/features/seguimiento/queries";
import { puedeEscribir, requireUser } from "@/lib/auth";

import { MovimientoForm } from "../_components/movimiento-form";

export const metadata = { title: "Nuevo movimiento — Maitén" };

export default async function NuevoMovimientoPage({
  searchParams,
}: {
  searchParams: Promise<{
    tipo?: string;
    cliente?: string;
    producto?: string;
    cantidad?: string;
    prospecto?: string;
    comprobante?: string;
    /** Copia los datos de un movimiento con NC total (adenda v1.3 §3). */
    desde?: string;
  }>;
}) {
  const user = await requireUser();
  if (!puedeEscribir(user.rol)) redirect("/movimientos");

  const sp = await searchParams;
  const abiertos=await db.select({id:conteosStock.id}).from(conteosStock).where(eq(conteosStock.estado,"BORRADOR")).limit(1);
  const [productos, clientes, lotes, precios, original, consignado, cfgConsig, prospectos] = await Promise.all([
    listProductosVenta(),
    listClientesActivos(),
    listLotes(),
    preciosVigentes(),
    sp.desde ? movimientoDetalle(sp.desde) : Promise.resolve(null),
    consignadoPorClienteProducto(),
    configConsignacion(),
    prospectosParaMovimientos(),
  ]);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <Link
          href="/movimientos"
          className="text-sm text-muted-foreground hover:underline"
        >
          ← Movimientos
        </Link>
        <h1 className="text-2xl font-semibold">
          {original ? "Cargar movimiento corregido" : "Nuevo movimiento"}
        </h1>
        {original ? (
          <p className="text-sm text-muted-foreground">
            Copiado del movimiento con nota de crédito total. Corregí lo que estaba mal antes de
            guardar.
          </p>
        ) : null}
      </div>
      {abiertos.length>0&&<p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">Hay un conteo en curso. Este movimiento puede cambiar el stock que se está contando. <Link href="/stock?tab=historial" className="underline">Ver conteo</Link></p>}
      <MovimientoForm
        productos={productos}
        clientes={clientes}
        lotes={lotes}
        precios={precios}
        puntoVentaSistema={puntoVentaSistema()}
        consignado={consignado}
        plazoConsignacion={cfgConsig.plazoDias}
        prospectos={prospectos}
        pre={
          original
            ? undefined
            : {
                tipo: sp.tipo,
                clienteId: sp.cliente,
                productoId: sp.producto,
                cantidad: sp.cantidad,
                prospectoId: sp.prospecto,
                comprobante: sp.comprobante,
              }
        }
        copiarDe={
          original && original.tipo !== "produccion"
            ? {
                tipo: original.tipo,
                clienteId: original.clienteId ?? "",
                medioPago: original.medioPago ?? "",
                observaciones: original.observaciones ?? "",
                items: original.items.map((i) => ({
                  productoId: i.productoId,
                  cantidad: String(i.cantidad),
                  precio: i.precioNeto ?? "",
                  bruto: i.precioBruto ?? undefined,
                  ancla: i.precioAncla === "bruto" ? ("bruto" as const) : ("neto" as const),
                })),
              }
            : undefined
        }
      />
    </div>
  );
}
