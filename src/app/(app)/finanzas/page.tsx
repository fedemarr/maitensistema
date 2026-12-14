import Link from "next/link";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  saldosClave,
  ventasPendientesDeFacturar,
} from "@/features/finanzas/queries";
import { requireUser } from "@/lib/auth";
import { fmtMoney, fmtNumber } from "@/lib/format";

export const metadata = { title: "Contabilidad — Maitén" };

export default async function FinanzasPage() {
  await requireUser();
  const [s, pend] = await Promise.all([
    saldosClave(),
    ventasPendientesDeFacturar(),
  ]);

  const tiles = [
    { label: "Caja", saldo: s.caja?.saldo ?? 0 },
    { label: "Banco", saldo: s.banco?.saldo ?? 0 },
    { label: "Mercadería", saldo: s.mercaderia?.saldo ?? 0 },
    {
      label: "Mercadería en consignación",
      saldo: s.mercaderiaConsignacion?.saldo ?? 0,
    },
    { label: "Deudores por ventas", saldo: s.deudores?.saldo ?? 0 },
    { label: "Proveedores a pagar", saldo: s.proveedores?.saldo ?? 0 },
  ];

  const rutas = [
    {
      href: "/finanzas/iva",
      titulo: "Libro IVA",
      desc: "Débito y crédito por mes de emisión; exportación para la contadora.",
    },
    {
      href: "/tesoreria?accion=apertura",
      titulo: "Asiento manual / apertura",
      desc: "Carga de saldos iniciales y ajustes de partida doble (admin).",
    },
    {
      href: "/finanzas/balance-general",
      titulo: "Balance general",
      desc: "Balance de comprobación y estado patrimonial por cuenta.",
    },
    {
      href: "/finanzas/resultados",
      titulo: "Estado de resultados",
      desc: "Ingresos, gastos y resultado del mes por cuenta contable.",
    },
    {
      href: "/finanzas/asientos",
      titulo: "Libro diario",
      desc: "Asientos de partida doble generados por cada movimiento.",
    },
    {
      href: "/finanzas/plan-cuentas",
      titulo: "Plan de cuentas",
      desc: "Alta, edición y activación de cuentas contables (admin).",
    },
    {
      href: "/costos-fijos",
      titulo: "Costos fijos",
      desc: "Presupuesto de gastos fijos por rubro, con vigencia.",
    },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Contabilidad</h1>
        <p className="text-sm text-muted-foreground">
          Contabilidad de partida doble: cada venta, compra, producción, cobro y
          pago genera su asiento al confirmarse. Las ventas se asientan cuando
          tienen comprobante (factura o &quot;sin comprobante&quot;).
        </p>
      </div>

      {pend.ventas > 0 && (
        <Link
          href="/movimientos"
          className="block rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 hover:bg-amber-100 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          ⚠️ <b>Ventas pendientes de facturar:</b> {pend.ventas} venta
          {pend.ventas === 1 ? "" : "s"} · {fmtNumber(pend.unidades)} u ·{" "}
          {fmtMoney(pend.costo)} a PPP · {fmtMoney(pend.neto)} neto. Todavía no
          tienen asiento ni deuda: se registran al emitir el comprobante.
        </Link>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <Card key={t.label}>
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-medium uppercase text-muted-foreground">
                {t.label}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">
                {fmtMoney(t.saldo)}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {rutas.map((r) => (
          <Link key={r.href} href={r.href} className="group">
            <Card className="h-full transition-colors group-hover:bg-muted/40">
              <CardHeader>
                <CardTitle className="text-base">{r.titulo}</CardTitle>
                <CardDescription>{r.desc}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
