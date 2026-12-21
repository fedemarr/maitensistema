import { PGlite } from "@electric-sql/pglite";
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const backup = JSON.parse(
  gunzipSync(
    readFileSync(readFileSync("backups/latest-pre-tesoreria.txt", "utf8")),
  ).toString(),
);
const pg = await PGlite.create();
try {
  await pg.exec(
    "create role authenticated;create schema auth;create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);",
  );
  await pg.exec(
    readFileSync("tests/fixtures/pre-tesoreria.sql", "utf8").replaceAll(
      "--> statement-breakpoint",
      "",
    ),
  );
  for (const e of JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ).entries.filter((e: { idx: number }) => e.idx >= 13 && e.idx < 19))
    await pg.exec(
      readFileSync("drizzle/" + e.tag + ".sql", "utf8").replaceAll(
        "--> statement-breakpoint",
        "",
      ),
    );
  const tables = await pg.query<{ tablename: string }>(
    "select tablename from pg_tables where schemaname='public'",
  );
  await pg.exec(
    "truncate " +
      tables.rows.map((t) => '"' + t.tablename + '"').join(",") +
      " cascade",
  );
  await pg.exec("set session_replication_role=replica");
  for (const [name, rows] of Object.entries(backup.tables) as [
    string,
    Record<string, unknown>[],
  ][]) {
    for (const row of rows) {
      const keys = Object.keys(row),
        query =
          'insert into "' +
          name.replaceAll('"', '""') +
          '"(' +
          keys.map((k) => '"' + k.replaceAll('"', '""') + '"').join(",") +
          ") overriding system value values (" +
          keys.map((_, i) => "$" + (i + 1)).join(",") +
          ")";
      try {
        await pg.query(
          query,
          keys.map((k) =>
            Array.isArray(row[k])&&backup.columns.some((c:{table_name:string;column_name:string;data_type:string})=>c.table_name===name&&c.column_name===k&&c.data_type==="ARRAY")
              ? "{"+(row[k] as unknown[]).map(v=>'"'+String(v).replaceAll("\\","\\\\").replaceAll('"','\\"')+'"').join(",")+"}"
              : row[k] !== null && typeof row[k] === "object"
              ? JSON.stringify(row[k])
              : row[k],
          ),
        );
      } catch (e) {
        throw Error(
          "No se pudo restaurar la tabla " +
            name +
            " (" +
            (e as { code?: string }).code +
            ").",
        );
      }
    }
  }
  await pg.exec("set session_replication_role=origin");
  const sql = readFileSync("drizzle/0019_envio_factura.sql", "utf8");
  await pg.transaction(async (tx) => {
    for (const stmt of sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean))
      await tx.exec(stmt);
  });
  const balance = await pg.query<{ n: number }>(
    "select count(*)::int n from(select a.id from asientos a join asiento_lineas l on l.asiento_id=a.id group by a.id having abs(sum(l.debe)-sum(l.haber))>0.005)t",
  );
  const stock = await pg.query<{
    producto_id: string;
    lote_id: string;
    unidades_en_deposito: number;
  }>("select * from stock_lotes");
  if (
    JSON.stringify(
      stock.rows
        .map(
          (r: {
            producto_id: string;
            lote_id: string;
            unidades_en_deposito: number;
          }) => [r.producto_id, r.lote_id, r.unidades_en_deposito].join(":"),
        )
        .sort(),
    ) !==
    JSON.stringify(
      backup.tables.stock_lotes
        .map(
          (r: {
            producto_id: string;
            lote_id: string;
            unidades_en_deposito: number;
          }) => [r.producto_id, r.lote_id, r.unidades_en_deposito].join(":"),
        )
        .sort(),
    )
  )
    throw Error("El ensayo cambió stock.");
  const after = await pg.query<{ id: string; cae: string; numero: number }>(
    "select id,cae,numero from facturas",
  );
  for (const f of backup.tables.facturas) {
    const n = after.rows.find((r) => r.id === f.id);
    if (!n || n.cae !== f.cae || n.numero !== f.numero)
      throw Error("Cambió un comprobante emitido.");
  }
  if (balance.rows[0].n) throw Error("El ensayo dejó asientos desbalanceados.");
  writeFileSync(
    "backups/rehearsal-envios-ok.json",
    JSON.stringify(
      {
        fecha: new Date().toISOString(),
        tablas: Object.keys(backup.tables).length,
        filas: Object.values(backup.tables as Record<string, unknown[]>).reduce(
          (a, r) => a + r.length,
          0,
        ),
        stockSinCambios: true,
        comprobantesSinCambios: true,
        desbalanceados: balance.rows[0].n,
      },
      null,
      2,
    ),
  );
  console.log(
    "Ensayo con copia de producción: OK; stock y comprobantes preservados; asientos balanceados.",
  );
} finally {
  await pg.close();
}
