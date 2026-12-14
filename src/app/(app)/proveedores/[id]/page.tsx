import { etiquetaIva } from "@/lib/iva";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq, desc } from "drizzle-orm";
import { db } from "@/db";
import { comprobantesProveedor, rubros } from "@/db/schema";
import { getProveedor, listProveedores } from "@/features/proveedores/queries";
import { historialCc, saldoEntidad } from "@/features/cc/queries";
import { puedeEscribir, requireUser } from "@/lib/auth";
import { fmtMoney, fmtDate } from "@/lib/format";
import { DatosProveedor } from "@/features/proveedores/datos";
import { ProveedorAcciones } from "./_acciones";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    u = await requireUser(),
    p = await getProveedor(id);
  if (!p) notFound();
  const [cc, saldo, comprobantes, lista, r] = await Promise.all([
    historialCc("proveedor", id),
    saldoEntidad("proveedor", id),
    db
      .select()
      .from(comprobantesProveedor)
      .where(eq(comprobantesProveedor.proveedorId, id))
      .orderBy(desc(comprobantesProveedor.fechaEmision)),
    listProveedores(),
    p.rubroHabitualId
      ? db.query.rubros.findFirst({ where: eq(rubros.id, p.rubroHabitualId) })
      : null,
  ]);
  const t = lista.find((t) => t.id === id),
    editable = puedeEscribir(u.rol);
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/proveedores" className="text-sm text-muted-foreground">
            ← Proveedores
          </Link>
          <h1 className="text-2xl font-semibold">
            {p.nombreFantasia || p.nombre}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {r?.nombre || "Sin concepto habitual"} ·{" "}
            {etiquetaIva(p.condicionIva)} · {p.plazoDias} días ·{" "}
            {p.activo ? "Activo" : "Inactivo"}
          </p>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Link
              className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground"
              href={`/tesoreria?vista=pagos&accion=factura_proveedor&tercero=${id}`}
            >
              Cargar factura
            </Link>
            <Link
              className="rounded-lg border px-3 py-2 text-sm"
              href={`/tesoreria?vista=pagos&accion=orden_pago&tercero=${id}`}
            >
              Pagar
            </Link>
            <Link
              className="rounded-lg border px-3 py-2 text-sm"
              href={`/proveedores/${id}/editar`}
            >
              Editar
            </Link>
            <ProveedorAcciones id={id} activo={p.activo} rol={u.rol} />
          </div>
        )}
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Comprado 12 meses", fmtMoney(t?.comprado ?? 0)],
          ["Le debemos", fmtMoney(saldo)],
          ["Vencido", fmtMoney(t?.vencido ?? 0)],
          ["Próximo vencimiento", t?.proximo ?? "—"],
        ].map(([k, v]) => (
          <div className="rounded-xl border bg-card p-4" key={k}>
            <p className="text-xs uppercase text-muted-foreground">{k}</p>
            <p className="mt-2 text-xl font-semibold">{v}</p>
          </div>
        ))}
      </div>
      <DatosProveedor p={p} concepto={r?.nombre ?? "—"} />
      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-4 font-semibold">Cuenta corriente</h2>
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {["Fecha", "Concepto", "Debemos", "Pagamos", "Saldo"].map(
                  (c) => (
                    <th key={c} className="p-2">
                      {c}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {cc.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="p-2">{fmtDate(c.fecha)}</td>
                  <td className="p-2">{c.concepto}</td>
                  <td className="p-2">{fmtMoney(Number(c.haber))}</td>
                  <td className="p-2">{fmtMoney(Number(c.debe))}</td>
                  <td className="p-2">
                    {fmtMoney(
                      cc
                        .slice(cc.indexOf(c))
                        .reduce(
                          (a, r) => a + Number(r.haber) - Number(r.debe),
                          0,
                        ),
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-4 font-semibold">Comprobantes</h2>
        <div className="overflow-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {[
                  "Fecha",
                  "Comprobante",
                  "Devengado",
                  "Total",
                  "Pendiente",
                  "Vence",
                  "Estado",
                  "PDF",
                  "",
                ].map((c, i) => (
                  <th key={i} className="p-2">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {comprobantes.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="p-2">{fmtDate(c.fechaEmision)}</td>
                  <td className="p-2">
                    {c.tipo} {c.numero}
                  </td>
                  <td className="p-2">{c.periodoDevengado}</td>
                  <td className="p-2">{fmtMoney(Number(c.total))}</td>
                  <td className="p-2">
                    {fmtMoney(Number(c.total) - Number(c.pagado))}
                  </td>
                  <td className="p-2">{fmtDate(c.vencimiento)}</td>
                  <td className="p-2">
                    {c.estado === "anulado" ? "Anulado" : c.estadoPago}
                  </td>
                  <td className="p-2">
                    {c.pdfPath && (
                      <a
                        target="_blank"
                        href={`/api/tesoreria/comprobantes/${c.id}/pdf`}
                      >
                        PDF
                      </a>
                    )}
                  </td>
                  <td className="p-2">
                    {editable &&
                      c.estado !== "anulado" &&
                      Number(c.total) > Number(c.pagado) && (
                        <Link
                          href={`/tesoreria?vista=pagos&accion=orden_pago&tercero=${id}`}
                        >
                          Pagar
                        </Link>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
