import { listSugerencias } from "@/features/sugerencias/queries";
import { requireUser } from "@/lib/auth";

import { SugerenciasList } from "./_components/sugerencias-list";

export const metadata = { title: "Reportes y sugerencias — Maitén" };

export default async function SugerenciasPage() {
  const user = await requireUser();
  const sugerencias = await listSugerencias(user.id, user.rol);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Reportes y sugerencias</h1>
        <p className="text-sm text-muted-foreground">
          El backlog del sistema: problemas, mejoras, ideas, consultas y
          adendas. Para cargar uno, usá <b>Nueva sugerencia</b> arriba a la
          derecha, desde la pantalla donde te pasó.
        </p>
      </div>

      <SugerenciasList sugerencias={sugerencias} />
    </div>
  );
}
