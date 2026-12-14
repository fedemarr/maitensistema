import Link from "next/link";

import { puntoVentaSistema } from "@/features/afip/lib/estado";
import { EMISOR } from "@/features/afip/lib/pdf";
import { requireUser } from "@/lib/auth";

export const metadata = { title: "Datos de la empresa — Maitén" };

function cuit(c: string) {
  return c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : c;
}

export default async function EmpresaPage() {
  await requireUser();
  const filas: [string, string][] = [
    ["Nombre comercial", EMISOR.nombreComercial],
    ["Razón social", EMISOR.razonSocial],
    ["CUIT", cuit(EMISOR.cuit)],
    ["Condición frente al IVA", EMISOR.condicionIva],
    ["Ingresos Brutos", EMISOR.ingresosBrutos],
    ["Inicio de actividades", EMISOR.inicioActividades],
    ["Domicilio comercial", EMISOR.domicilio],
    ["Punto de venta del sistema", String(puntoVentaSistema()).padStart(5, "0")],
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <Link href="/config" className="text-sm text-muted-foreground hover:underline">
          ← Configuración
        </Link>
        <h1 className="text-2xl font-semibold">Datos de la empresa</h1>
        <p className="text-sm text-muted-foreground">
          Los datos fiscales que salen en facturas, notas de crédito y remitos.
        </p>
      </div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <table className="w-full text-sm">
          <tbody>
            {filas.map(([k, v]) => (
              <tr key={k} className="border-b last:border-0">
                <td className="w-1/3 p-3 text-muted-foreground">{k}</td>
                <td className="p-3 font-medium">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Son los datos registrados en ARCA. Si alguno cambia (por ejemplo, el domicilio), avisale a
        Fede: hay que actualizarlo también en ARCA para que las facturas salgan bien.
      </p>
    </div>
  );
}
