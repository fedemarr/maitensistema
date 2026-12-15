import Link from "next/link";

import { datosInicio } from "@/features/inicio/queries";
import { ParaHoy } from "@/features/inicio/para-hoy";
import type { Aviso, Numero } from "@/features/inicio/schema";
import { alertasTN } from "@/features/tiendanube/queries";
import { requireUser } from "@/lib/auth";
import { fmtMoney } from "@/lib/format";

export const metadata = { title: "Inicio — Maitén" };

/*
 * Inicio (adenda v1.14): tres franjas — "Para hacer hoy", avisos y números del
 * mes. No tiene reglas propias (D-104): cada línea, aviso y número sale del
 * módulo y lleva a él. Sin accesos rápidos (D-103). Mismo Inicio para todos (D-105).
 */
export default async function InicioPage() {
  const user = await requireUser();
  const [d, tn] = await Promise.all([datosInicio(user.id), alertasTN()]);

  return (
    <div className="mx-auto max-w-[1200px] space-y-5">
      <ParaHoy lineas={d.lineas} usuarioId={user.id} nombre={user.nombre} hoy={d.hoy} />

      {tn.firmaRechazada && (
        <Link
          href="/tiendanube"
          className="block rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
        >
          ⛔ <b>Tienda Nube:</b> la tienda está mandando pedidos que el sistema rechaza (firma
          inválida). Los pedidos nuevos no están entrando.
        </Link>
      )}

      <div>
        <p className="mb-2 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
          Avisos · para tener en vista
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {d.avisos.map((a) => (
            <TarjetaAviso key={a.id} a={a} />
          ))}
        </div>
      </div>

      <div>
        <p className="mb-2 text-[11px] font-bold uppercase tracking-widest text-muted-foreground">
          Números · {d.mes}
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {d.numeros.map((n) => (
            <TarjetaNumero key={n.id} n={n} />
          ))}
        </div>
      </div>
    </div>
  );
}

const TONO = {
  ok: "bg-card",
  ambar: "border-amber-300 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/20",
  rojo: "border-red-300 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20",
} as const;
const PUNTO = { verde: "bg-emerald-600", amarillo: "bg-amber-500", rojo: "bg-red-600" } as const;

function TarjetaAviso({ a }: { a: Aviso }) {
  return (
    <div className={`relative rounded-xl border p-4 transition-shadow hover:shadow-sm ${TONO[a.tono]}`}>
      {/* Toda la tarjeta lleva al módulo; el enlace extra queda por encima. */}
      <Link href={a.href} className="absolute inset-0 rounded-xl" aria-label={a.titulo} />
      <h3 className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wide text-muted-foreground">
        {a.titulo}
        <span className="font-semibold normal-case tracking-normal text-primary">ver →</span>
      </h3>
      {a.filas.length ? (
        <ul className="divide-y text-[13px]">
          {a.filas.map((f, i) => (
            <li key={i} className="flex justify-between gap-3 py-1.5">
              <span className="min-w-0">
                {f.punto && <span className={`mr-1.5 inline-block size-2 rounded-full ${PUNTO[f.punto]}`} />}
                {f.texto}
              </span>
              <span
                className={`shrink-0 text-right text-xs ${f.rojo ? "font-semibold text-red-700 dark:text-red-400" : "text-muted-foreground"}`}
              >
                {f.dato}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{a.vacio}</p>
      )}
      {a.extra && (
        <p className="mt-1.5 flex items-start justify-between gap-2 border-t pt-1.5 text-xs text-muted-foreground">
          {a.extra.texto}
          <Link href={a.extra.href} className="relative z-10 shrink-0 font-semibold text-primary hover:underline">
            {a.extra.label}
          </Link>
        </p>
      )}
    </div>
  );
}

function TarjetaNumero({ n }: { n: Numero }) {
  return (
    <Link href={n.href} className="rounded-xl border bg-card p-4 transition-colors hover:border-primary">
      <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">{n.titulo}</p>
      <p className="my-1 text-xl font-bold tabular-nums">{fmtMoney(n.valor)}</p>
      <p className="text-xs text-muted-foreground">
        {n.detalle.map((x, i) => (
          <span key={i}>
            {i > 0 && " · "}
            <span
              className={
                x.tono === "rojo"
                  ? "font-semibold text-red-700 dark:text-red-400"
                  : x.tono === "verde"
                    ? "font-semibold text-emerald-700 dark:text-emerald-400"
                    : ""
              }
            >
              {x.texto}
            </span>
          </span>
        ))}
      </p>
    </Link>
  );
}
