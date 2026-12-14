import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { createDb, createPool } from "../src/db.js";
import { runMigrations } from "../src/migrate.js";
import { testDatabaseUrl } from "./helpers/db.js";

/** Crea (si falta) y migra la BD de tests una sola vez antes de toda la suite. */
export default async function setup(): Promise<void> {
  const env = { ...loadEnv("test", process.cwd(), ""), ...process.env };
  if (!env["DATABASE_URL"] && !env["TEST_DATABASE_URL"]) return;
  const url = new URL(testDatabaseUrl(env));
  const dbName = decodeURIComponent(url.pathname.slice(1));

  const admin = new URL(url);
  admin.pathname = "/postgres";
  const adminPool = createPool(admin.toString());
  try {
    const found = await adminPool.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (found.rowCount === 0)
      await adminPool.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
  } finally {
    await adminPool.end();
  }

  const pool = createPool(url.toString());
  try {
    await runMigrations(createDb(pool), fileURLToPath(new URL("../drizzle", import.meta.url)));
  } finally {
    await pool.end();
  }
}
