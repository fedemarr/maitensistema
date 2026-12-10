import { db } from "@/db";
import { planCuentas } from "@/db/schema";
import { listRubros } from "@/features/rubros/queries";
import { puedeEscribir, requireUser } from "@/lib/auth";

import { RubrosManager } from "./_rubros-manager";

export const metadata = { title: "Rubros — Maitén" };

export default async function RubrosPage() {
  const user = await requireUser();
  const rubros = await listRubros();
  const editable = puedeEscribir(user.rol);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Rubros</h1>
        <p className="text-sm text-muted-foreground">
          Maestro único de conceptos con su cuenta contable.
        </p>
      </div>

      <RubrosManager
        rubros={rubros}
        editable={editable}
        cuentas={await db.select().from(planCuentas)}
      />
    </div>
  );
}
