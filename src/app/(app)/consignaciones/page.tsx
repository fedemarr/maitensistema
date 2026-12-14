import { puntoVentaSistema } from "@/features/afip/lib/estado";
import { listClientes } from "@/features/clientes/queries";
import { ConsignacionesPanel } from "@/features/consignaciones/panel";
import {
  consignacionesPorCliente,
  historialConsignaciones,
} from "@/features/consignaciones/queries";
import { listStockProductos } from "@/features/stock/queries";
import { puedeEscribir, requireUser } from "@/lib/auth";

export const metadata = { title: "Consignaciones — Maitén" };

export default async function ConsignacionesPage() {
  const user = await requireUser();
  const [data, historial, clientes, stock] = await Promise.all([
    consignacionesPorCliente(),
    historialConsignaciones(),
    listClientes(),
    listStockProductos(),
  ]);
  // Lote FEFO por producto (el que vence antes, con depósito y no vencido).
  const productos = stock
    .filter((p) => p.activo)
    .map((p) => {
      const disponibles = p.lotes.filter(
        (l) => l.enDeposito > 0 && l.estado !== "vencido",
      );
      return {
        id: p.id,
        nombre: p.nombre,
        ppp: p.ppp,
        disponible: disponibles.reduce((a, l) => a + l.enDeposito, 0),
        fefo: disponibles[0]
          ? {
              lote: disponibles[0].lote,
              vence: disponibles[0].vencimiento,
              estado: disponibles[0].estado,
              unidades: disponibles[0].enDeposito,
            }
          : null,
      };
    });
  return (
    <ConsignacionesPanel
      clientes={data.clientes}
      config={{
        plazoDias: data.config.plazoDias,
        avisoDias: data.config.avisoDias,
        remitoTipo: data.config.remitoTipo as "X" | "R",
        remitoLeyenda: data.config.remitoLeyenda,
      }}
      umbrales={data.umbrales}
      historial={historial}
      clientesAlta={clientes
        .filter((c) => c.activo)
        .map((c) => ({
          id: c.id,
          nombre: c.nombre,
          condicionIva: c.condicionIva,
          mail: c.mailFacturacion ?? c.mailContacto,
        }))}
      productos={productos}
      puntoVentaSistema={puntoVentaSistema()}
      editable={puedeEscribir(user.rol)}
      admin={user.rol === "admin"}
    />
  );
}
