import { getIntegracionTN, pedidosTN } from "@/features/tiendanube/queries";
import { PedidosTNPanel } from "@/features/tiendanube/pedidos-panel";
import { puedeEscribir, requireUser } from "@/lib/auth";

export const metadata = { title: "Pedidos Tienda Nube — Maitén" };

export default async function PedidosTiendanubePage() {
  const user = await requireUser();
  const [tn, pedidos] = await Promise.all([getIntegracionTN(), pedidosTN()]);
  const d = (tn?.datos ?? {}) as Record<string, unknown>;
  return (
    <PedidosTNPanel
      conectada={tn?.estado === "conectado"}
      ultimoSync={tn?.ultimoSync ?? null}
      syncResumen={(d.ultimoSyncResumen as { actualizados?: number; sinMatch?: number; errores?: number } | undefined) ?? null}
      ultimoWebhook={(d.ultimoWebhook as { fecha?: string; evento?: string | null } | undefined) ?? null}
      firmaInvalida={(d.firmaInvalida as { fecha?: string; veces?: number } | undefined) ?? null}
      ultimoControl={
        (d.ultimoControl as
          | {
              fecha?: string;
              enTienda?: number;
              procesados?: number;
              nuevos?: number;
              errores?: number;
              webhooks?: { evento: string; url: string }[] | null;
            }
          | undefined) ?? null
      }
      pedidos={pedidos}
      editable={puedeEscribir(user.rol)}
    />
  );
}
