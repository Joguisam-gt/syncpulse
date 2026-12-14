import { sql } from "drizzle-orm";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { createDb, createPool, type Db } from "../../src/db.js";

/**
 * Helper de tests de integración. Usa una BD aparte (`<nombre>_test`, creada y migrada por
 * `global-setup.ts`) para no borrar los datos de desarrollo. Sin `DATABASE_URL` los
 * tests que lo usan se omiten con `describe.skipIf(!hasDb)`.
 */
export const hasDb = Boolean(process.env["DATABASE_URL"]);

export const TEST_PAIRING_KEY = "test-pairing-key";

/** Deriva la URL de la BD de tests: `TEST_DATABASE_URL` o `DATABASE_URL` con `_test` en el nombre. */
export function testDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const explicit = env["TEST_DATABASE_URL"];
  if (explicit) return explicit;
  const url = new URL(env["DATABASE_URL"] ?? "");
  url.pathname = `${url.pathname}_test`;
  return url.toString();
}

export interface TestContext {
  orm: Db;
  app: Express;
  /** Vacía todas las tablas de datos (llamar en `beforeEach`). */
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export function createTestContext(): TestContext {
  const pool = createPool(testDatabaseUrl());
  const orm = createDb(pool);
  const app = createApp({ db: pool, orm, pairingKey: TEST_PAIRING_KEY });
  return {
    orm,
    app,
    reset: async () => {
      await orm.execute(
        sql`TRUNCATE checkins, conflicts, idempotency_keys, scans, tickets, devices, gates, events RESTART IDENTITY CASCADE`,
      );
      await orm.execute(sql`ALTER SEQUENCE tickets_seq RESTART WITH 1`);
    },
    close: () => pool.end(),
  };
}
