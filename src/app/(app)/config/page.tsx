import Link from "next/link";

import { requireUser } from "@/lib/auth";

export const metadata = { title: "Configuración — Maitén" };

/**
 * Configuración general: solo lo transversal. Lo propio de un módulo vive
 * adentro del módulo (Stock, Consignaciones, Tesorería → Banco, Contabilidad).
 */
export default async function ConfiguracionPage() {
  const user = await requireUser();
  const admin = user.rol === "admin";
  const items = [
    {
      href: "/config/empresa",
      titulo: "Datos de la empresa",
      desc: "Razón social, CUIT, domicilio y datos fiscales que salen en facturas y remitos.",
    },
    {
      href: "/config/rubros",
      titulo: "Rubros",
      desc: "Maestro de conceptos de gasto y compra con su cuenta contable.",
    },
    {
      href: "/config/usuarios",
      titulo: "Usuarios",
      desc: "Quién entra al sistema y con qué rol.",
      soloAdmin: true,
    },
    {
      href: "/config/integraciones",
      titulo: "Integraciones",
      desc: "Tienda Nube (pedidos y stock) y ARCA (facturación electrónica).",
      soloAdmin: true,
    },
    {
      href: "/seguridad",
      titulo: "Seguridad",
      desc: "Auditoría: quién hizo qué y cuándo.",
    },
  ].filter((i) => admin || !i.soloAdmin);
  const enModulos = [
    { href: "/stock?tab=configuracion", titulo: "Stock", desc: "Umbrales de vencimiento y motivos de ajuste." },
    { href: "/consignaciones?tab=conf", titulo: "Consignaciones", desc: "Plazo para rendir, avisos y remito (pestaña Configuración)." },
    { href: "/config/reglas-conciliacion", titulo: "Tesorería → Banco y conciliación", desc: "Reglas de conciliación." },
    { href: "/costos-fijos", titulo: "Contabilidad", desc: "Costos fijos (presupuesto por rubro)." },
  ];
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Configuración</h1>
        <p className="text-sm text-muted-foreground">
          Lo que vale para todo el sistema. Las configuraciones de cada módulo están adentro del
          módulo.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((i) => (
          <Link
            key={i.href}
            href={i.href}
            className="rounded-xl border bg-card p-4 transition-colors hover:bg-muted/40"
          >
            <p className="font-semibold">{i.titulo}</p>
            <p className="text-sm text-muted-foreground">{i.desc}</p>
          </Link>
        ))}
      </div>
      <div>
        <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
          Configuración dentro de cada módulo
        </h2>
        <ul className="space-y-1.5 text-sm">
          {enModulos.map((i) => (
            <li key={i.href}>
              <Link href={i.href} className="font-medium text-primary hover:underline">
                {i.titulo}
              </Link>{" "}
              <span className="text-muted-foreground">· {i.desc}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
