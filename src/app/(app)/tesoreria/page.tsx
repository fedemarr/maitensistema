import { requireUser, puedeEscribir } from "@/lib/auth";
import { datosTesoreria } from "@/features/tesoreria/queries";
import { TesoreriaPanel } from "@/features/tesoreria/panel";
export default async function Page() {
  const user = await requireUser();
  return (
    <TesoreriaPanel
      data={await datosTesoreria()}
      editable={puedeEscribir(user.rol)}
      admin={user.rol === "admin"}
    />
  );
}
