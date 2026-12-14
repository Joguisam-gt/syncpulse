import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Db } from "./db.js";

/** Aplica las migraciones versionadas de `migrationsFolder` (idempotente). */
export async function runMigrations(db: Db, migrationsFolder: string): Promise<void> {
  await migrate(db, { migrationsFolder });
}
