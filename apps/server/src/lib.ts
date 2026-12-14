/**
 * API de librería del servidor (para el simulador y otras herramientas). Sin efectos
 * secundarios: `index.ts` es el único punto de entrada que abre puertos.
 */
import { fileURLToPath } from "node:url";

export { createApp, type AppDeps } from "./app.js";
export { createAppFromEnv, type AppFromEnv } from "./bootstrap.js";
export { createDb, createPool, type Db } from "./db.js";
export { runMigrations } from "./migrate.js";
export { hashToken } from "./auth.js";
export {
  SEED_EVENT_ID,
  SEED_DEVICES,
  SEED_GATES,
  seedDatabase,
  seedDeviceToken,
  seedTicketId,
  type SeedOptions,
  type SeedResult,
} from "./seed.js";
export * as schema from "./schema.js";

/** Carpeta con las migraciones versionadas de Drizzle (sirve desde `src/` y desde `dist/`). */
export function migrationsFolder(): string {
  return fileURLToPath(new URL("../drizzle", import.meta.url));
}
