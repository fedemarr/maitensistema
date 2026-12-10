import { requireUser, puedeEscribir } from "@/lib/auth";
import { datosFacturacion } from "@/features/facturacion/queries";
import { FacturacionPanel } from "@/features/facturacion/panel";
export default async function Page() {
  const u = await requireUser();
  return (
    <FacturacionPanel
      data={await datosFacturacion()}
      editable={puedeEscribir(u.rol)}
    />
  );
}
