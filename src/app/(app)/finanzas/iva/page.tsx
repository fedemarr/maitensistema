import { requireUser } from "@/lib/auth";
import { libroIva } from "@/features/finanzas/iva";
import { hoy } from "@/features/tesoreria/schema";
import { fmtMoney } from "@/lib/format";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ mes?: string }>;
}) {
  await requireUser();
  const p = await searchParams,
    mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.mes ?? "")
      ? p.mes!
      : hoy().slice(0, 7),
    r = await libroIva(mes);
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold">Libro IVA</h1>
      <p className="text-sm text-muted-foreground">
        Por mes de emisión. Las compras B/C, tickets y sin respaldo fiscal no
        generan crédito.
      </p>
      <form className="flex gap-3">
        <input
          type="month"
          name="mes"
          defaultValue={mes}
          className="rounded border p-2"
        />
        <button className="rounded bg-primary px-3 text-primary-foreground">
          Consultar
        </button>
        <a className="p-2 underline" href={`/api/finanzas/iva?mes=${mes}`}>
          Exportar CSV para la contadora
        </a>
      </form>
      <p>
        Débito {fmtMoney(r.debito)} · Crédito {fmtMoney(r.credito)} · Saldo{" "}
        {fmtMoney(r.debito - r.credito)}
      </p>
      {[
        { nombre: "Ventas", items: r.ventas },
        { nombre: "Compras · Facturas A", items: r.compras },
      ].map((s) => (
        <section
          className="overflow-auto rounded-xl border bg-card p-4"
          key={s.nombre}
        >
          <h2 className="mb-4 font-semibold">{s.nombre}</h2>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {[
                  "Fecha",
                  "Tercero",
                  "CUIT / DNI",
                  "Comprobante",
                  "Neto",
                  "IVA",
                  "Total",
                ].map((c) => (
                  <th className="p-2" key={c}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.items.map((f, i) => (
                <tr key={i} className="border-t">
                  <td className="p-2">{f.fecha}</td>
                  <td className="p-2">{f.tercero}</td>
                  <td className="p-2">{f.documento}</td>
                  <td className="p-2">{f.comprobante}</td>
                  <td className="p-2">{fmtMoney(Number(f.neto))}</td>
                  <td className="p-2">{fmtMoney(Number(f.iva))}</td>
                  <td className="p-2">{fmtMoney(Number(f.total))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
