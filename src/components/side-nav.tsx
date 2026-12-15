"use client";

import {
  ArrowLeftRightIcon,
  BeakerIcon,
  BoxesIcon,
  BookOpenIcon,
  ChartColumnIcon,
  ClipboardListIcon,
  FactoryIcon,
  LandmarkIcon,
  LifeBuoyIcon,
  LayoutDashboardIcon,
  ReceiptTextIcon,
  SettingsIcon,
  ShoppingCartIcon,
  PackageIcon,
  TagIcon,
  TargetIcon,
  TruckIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

type Item = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Otras rutas que pertenecen al ítem (sus configuraciones viven adentro). */
  incluye?: string[];
};

/**
 * Menú por áreas (reporte 13/12): Operaciones sigue el proceso de punta a punta,
 * Comercial es el día a día de la venta, Finanzas es lo de Nati y la contadora.
 * Las URLs no cambian; las configuraciones propias de un módulo cuelgan de él.
 */
const NAV: { seccion: string | null; items: Item[] }[] = [
  {
    seccion: null,
    items: [{ href: "/", label: "Inicio", icon: LayoutDashboardIcon }],
  },
  {
    seccion: "Operaciones",
    items: [
      { href: "/proveedores", label: "Proveedores", icon: TruckIcon },
      { href: "/insumos", label: "Insumos", icon: BeakerIcon },
      { href: "/produccion", label: "Producción", icon: FactoryIcon },
      { href: "/productos", label: "Productos", icon: PackageIcon },
      { href: "/stock", label: "Stock", icon: BoxesIcon },
    ],
  },
  {
    seccion: "Comercial",
    items: [
      { href: "/seguimiento", label: "Seguimiento comercial", icon: TargetIcon },
      { href: "/movimientos", label: "Movimientos", icon: ArrowLeftRightIcon },
      { href: "/tiendanube", label: "Pedidos Tienda Nube", icon: ShoppingCartIcon },
      { href: "/consignaciones", label: "Consignaciones", icon: ClipboardListIcon },
      { href: "/clientes", label: "Clientes", icon: UsersIcon },
      { href: "/precios", label: "Precios", icon: TagIcon },
    ],
  },
  {
    seccion: "Finanzas",
    items: [
      { href: "/facturacion", label: "Facturación", icon: ReceiptTextIcon },
      {
        href: "/tesoreria",
        label: "Tesorería",
        icon: LandmarkIcon,
        incluye: ["/config/reglas-conciliacion"],
      },
      {
        href: "/finanzas",
        label: "Contabilidad",
        icon: BookOpenIcon,
        incluye: ["/costos-fijos"],
      },
    ],
  },
  {
    seccion: "Análisis",
    items: [{ href: "/reportes", label: "Reportes", icon: ChartColumnIcon }],
  },
  {
    seccion: "Sistema",
    items: [
      { href: "/sugerencias", label: "Sugerencias", icon: LifeBuoyIcon },
      {
        href: "/config",
        label: "Configuración",
        icon: SettingsIcon,
        incluye: ["/seguridad"],
      },
    ],
  },
];

const coincide = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

/** El ítem activo es el de la ruta más específica que coincide (así
 * /config/reglas-conciliacion marca Tesorería y no Configuración). */
function hrefActivo(pathname: string): string | null {
  let mejor: { href: string; largo: number } | null = null;
  for (const g of NAV)
    for (const it of g.items)
      for (const r of [it.href, ...(it.incluye ?? [])])
        if (coincide(pathname, r) && (!mejor || r.length > mejor.largo))
          mejor = { href: it.href, largo: r.length };
  return mejor?.href ?? null;
}

export function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const activo = hrefActivo(pathname);

  return (
    <nav className="flex flex-col gap-5 px-3 py-4">
      {NAV.map((grupo) => (
        <div key={grupo.seccion ?? "inicio"}>
          {grupo.seccion && (
            <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
              {grupo.seccion}
            </p>
          )}
          <ul className="space-y-0.5">
            {grupo.items.map((it) => {
              const Icon = it.icon;
              const active = activo === it.href;
              return (
                <li key={it.href}>
                  <Link
                    href={it.href}
                    prefetch={false}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors",
                      active
                        ? "bg-sidebar-primary font-medium text-sidebar-primary-foreground shadow-sm"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-4 shrink-0",
                        !active && "text-muted-foreground",
                      )}
                    />
                    {it.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
