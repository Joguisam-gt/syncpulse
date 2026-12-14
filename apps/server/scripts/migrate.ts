import { fileURLToPath } from "node:url";
import { createDb, createPool } from "../src/db.js";
import { runMigrations } from "../src/migrate.js";

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) {
  console.error("Falta DATABASE_URL (copia .env.example a .env).");
  process.exit(1);
}

const pool = createPool(databaseUrl);
try {
  await runMigrations(createDb(pool), fileURLToPath(new URL("../drizzle", import.meta.url)));
  console.log("Migraciones aplicadas.");
} finally {
  await pool.end();
}
