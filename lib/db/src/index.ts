import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

function normalizeDatabaseUrl(connectionString: string): string {
  const url = new URL(connectionString);

  // The self-hosted Supavisor instance on the production VPS identifies the
  // default tenant through the qualified database user. Keep other database
  // URLs untouched, including hosted and development environments.
  if (
    url.hostname === "127.0.0.1"
    && url.port === "6543"
    && url.username === "postgres"
  ) {
    url.username = "supabase_admin.default";
  }

  return url.toString();
}

export const pool = new Pool({
  connectionString: normalizeDatabaseUrl(process.env.DATABASE_URL),
  // API_WORKERS cluster processes each get their own pool; PGPOOL_MAX is per process.
  // Oracle: 4 workers x 20 = 80 max connections, under Postgres max_connections=200.
  // Hostinger: goes through Supavisor (6543), 2000 client connections allowed.
  max: Number(process.env.PGPOOL_MAX ?? 20),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  keepAlive: true,
});
export const db = drizzle(pool, { schema });

export * from "./schema";
