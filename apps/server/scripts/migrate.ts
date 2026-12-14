import { fileURLToPath } from "node:url";
import { createDb, createPool } from "../src/db.js";
import { runMigrations } from "../src/migrate.js";

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) {
  console.error("Falta DATABASE_URL (copia .env.example a .env).");
  process.exit(1);
}

// Sin statement_timeout: una migración (p. ej. un índice sobre una tabla grande) puede tardar.
const pool = createPool(databaseUrl, { statementTimeoutMs: 0 });
try {
  await runMigrations(createDb(pool), fileURLToPath(new URL("../drizzle", import.meta.url)));
  console.log("Migraciones aplicadas.");
} finally {
  await pool.end();
}
