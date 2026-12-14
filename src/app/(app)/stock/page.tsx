import { db } from "@/db";
import { motivosAjuste } from "@/db/schema";
import { requireUser, puedeEscribir } from "@/lib/auth";
import {
  configStock,
  historialStock,
  listStockProductos,
  consistenciaStock,
} from "@/features/stock/queries";
import { StockPanel } from "@/features/stock/panel";
export const metadata = { title: "Stock — Maitén" };
export default async function Page() {
  const u = await requireUser();
  const [productos, config, historial, motivos, consistencia] =
    await Promise.all([
      listStockProductos(),
      configStock(),
      historialStock(),
      db.select().from(motivosAjuste),
      u.rol === "admin" ? consistenciaStock() : Promise.resolve([]),
    ]);
  return (
    <StockPanel
      productos={productos}
      config={config}
      historial={historial}
      motivos={motivos}
      consistencia={Array.from(consistencia)}
      usuario={u.nombre}
      usuarioId={u.id}
      editable={puedeEscribir(u.rol)}
      admin={u.rol === "admin"}
    />
  );
}
