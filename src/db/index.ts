import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL no está seteada.");
}

// Pooler de Supabase en modo SESIÓN (puerto 5432).
//  - NO usar el modo transacción (6543): postgres.js pipelinea varias
//    consultas concurrentes por conexión y el pooler transaccional de
//    Supabase se cuelga con eso (páginas con Promise.all de 6+ queries).
//  - `prepare: false` porque igual pasa por el pooler.
//  - Una conexión por instancia y cierre rápido de conexiones ociosas:
//    distintas funciones de Vercel comparten el límite del pooler (15).
const client = postgres(process.env.DATABASE_URL, {
  prepare: false,
  max: 1,
  idle_timeout: 2,
});

export const db = drizzle(client, { schema, casing: "snake_case" });
