import postgres from "postgres";
import { mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
const db = postgres(process.env.DATABASE_URL!, {
  max: 1,
  prepare: false,
  connect_timeout: 15,
});
try {
  const data = await db.begin(
    "isolation level repeatable read read only",
    async (tx) => {
      const names = await tx<
        { tablename: string }[]
      >`select tablename from pg_tables where schemaname='public' order by tablename`;
      const tables: Record<string, unknown[]> = {};
      for (const { tablename } of names) {
        const rows = await tx.unsafe<{ data: unknown }[]>(
          'select row_to_json(t) data from public."' +
            tablename.replaceAll('"', '""') +
            '" t',
        );
        tables[tablename] = rows.map((r) => r.data);
      }
      const columns =
        await tx`select table_name,column_name,data_type,udt_name,is_nullable,column_default from information_schema.columns where table_schema='public' order by table_name,ordinal_position`;
      const constraints =
        await tx`select c.conrelid::regclass::text tabla,c.conname,pg_get_constraintdef(c.oid) definicion from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public'`;
      const buckets = await tx`select * from storage.buckets`;
      const migrations = await tx`select * from drizzle.__drizzle_migrations`;
      const balances =
        await tx`select p.codigo,sum(l.debe-l.haber)::text saldo from plan_cuentas p left join asiento_lineas l on l.cuenta_id=p.id group by p.codigo`;
      return {
        createdAt: new Date().toISOString(),
        tables,
        columns,
        constraints,
        buckets,
        migrations,
        balances,
      };
    },
  );
  mkdirSync("backups", { recursive: true });
  const path =
    "backups/pre-tesoreria-" +
    new Date().toISOString().replace(/[:.]/g, "-") +
    ".json.gz";
  const bytes = gzipSync(JSON.stringify(data));
  writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
  writeFileSync("backups/latest-pre-tesoreria.txt", path, { mode: 0o600 });
  console.log(
    JSON.stringify({
      backup: path,
      tablas: Object.keys(data.tables).length,
      filas: Object.values(data.tables).reduce((a, t) => a + t.length, 0),
      bytes: bytes.length,
    }),
  );
} finally {
  await db.end();
}
