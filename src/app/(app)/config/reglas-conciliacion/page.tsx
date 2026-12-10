import { requireUser, puedeEscribir } from "@/lib/auth";
import { db } from "@/db";
import { reglasConciliacion, planCuentas, cuentasTesoreria } from "@/db/schema";
import { ReglasPanel } from "@/features/tesoreria/reglas-panel";
export default async function Page() {
  const u = await requireUser(),
    [reglas, plan, cuentas] = await Promise.all([
      db.select().from(reglasConciliacion),
      db.select().from(planCuentas),
      db.select().from(cuentasTesoreria),
    ]);
  return (
    <ReglasPanel
      reglas={reglas}
      plan={plan}
      cuentas={cuentas}
      editable={puedeEscribir(u.rol)}
    />
  );
}
