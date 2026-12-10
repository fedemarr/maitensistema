import postgres from "postgres";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const url = process.env.DATABASE_URL;
if (!url) throw Error("Falta DATABASE_URL");
const prod = readFileSync(".env.production.local", "utf8"),
  publicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
  ref = new URL(publicUrl).hostname.split(".")[0];
if (!prod.includes(publicUrl) || !new URL(url).username.includes(ref))
  throw Error("La base local y el proyecto de producción no coinciden.");
const db = postgres(url, {
  max: 1,
  prepare: false,
  connect_timeout: 15,
  idle_timeout: 5,
});
try {
  const [v] =
    await db`select current_setting('server_version') version,current_database() db`;
  const applied = await db<
    { hash: string }[]
  >`select hash from drizzle.__drizzle_migrations`;
  const j = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
  const missing = j.entries
    .filter(
      (e: { tag: string }) =>
        !applied.some(
          (a) =>
            a.hash ===
            createHash("sha256")
              .update(readFileSync("drizzle/" + e.tag + ".sql"))
              .digest("hex"),
        ),
    )
    .map((e: { tag: string }) => e.tag);
  const [dup] =
    await db`select count(*)::int cantidad from (select regexp_replace(cuit,'\D','','g') c from proveedores where cuit is not null and cuit<>'' group by c having count(*)>1) t`;
  const [conflicts] =
    await db`select count(*)::int cantidad from plan_cuentas where codigo in ('5.3.1','5.3.2','5.3.3')`;
  const [counts] =
    await db`select (select count(*) from clientes)::int clientes,(select count(*) from proveedores)::int proveedores,(select count(*) from movimientos)::int movimientos,(select count(*) from facturas)::int facturas,(select count(*) from asientos)::int asientos`;
  const [balance] =
    await db`select count(*)::int desbalanceados from (select a.id from asientos a join asiento_lineas l on l.asiento_id=a.id group by a.id having abs(sum(l.debe)-sum(l.haber))>0.005)t`;
  console.log(
    JSON.stringify(
      {
        destinoCoincide: true,
        postgres: v.version,
        pendientes: missing,
        cuitDuplicados: dup.cantidad,
        codigosOcupados: conflicts.cantidad,
        datos: counts,
        contabilidad: balance,
      },
      null,
      2,
    ),
  );
  if (
    dup.cantidad ||
    conflicts.cantidad ||
    missing.some((s: string) => s !== "0013_tesoreria_facturacion")
  )
    throw Error("Hay diferencias que requieren resolver antes de migrar.");
} finally {
  await db.end();
}
