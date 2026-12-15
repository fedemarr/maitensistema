import { SeguimientoPanel } from "@/features/seguimiento/panel";
import { seguimiento, ventasVinculables } from "@/features/seguimiento/queries";
import { puedeEscribir, requireUser } from "@/lib/auth";

export const metadata = { title: "Seguimiento comercial — Maitén" };

export default async function SeguimientoPage() {
  const user = await requireUser();
  const [data, ventas] = await Promise.all([seguimiento(), ventasVinculables()]);
  return (
    <SeguimientoPanel
      prospectos={data.prospectos}
      etiquetas={data.etiquetas}
      diasFrio={data.diasFrio}
      responsables={data.responsables}
      ventasVinculables={ventas.map((v) => ({ ...v, neto: Number(v.neto) }))}
      usuarioId={user.id}
      editable={puedeEscribir(user.rol)}
    />
  );
}
