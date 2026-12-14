import { sql } from "drizzle-orm";
import type { Express } from "express";
import { createApp, type AppDeps } from "../../src/app.js";
import { createDb, createPool, type Db } from "../../src/db.js";

/**
 * Helper de tests de integración. Usa una BD aparte (`<nombre>_test`, creada y migrada por
 * `global-setup.ts`) para no borrar los datos de desarrollo. Sin `DATABASE_URL` los
 * tests que lo usan se omiten con `describe.skipIf(!hasDb)`.
 */
export const hasDb = Boolean(process.env["DATABASE_URL"]);

export const TEST_PAIRING_KEY = "test-pairing-key";
export const TEST_ADMIN_KEY = "test-admin-key";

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
  /** App adicional sobre la misma BD con otras dependencias (p. ej. sin `adminKey`). */
  makeApp: (over: Partial<AppDeps>) => Express;
  /** Vacía todas las tablas de datos (llamar en `beforeEach`). */
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export interface TestContextOptions {
  /** Reloj del servidor (desfase de dispositivos); por defecto la hora real. */
  now?: () => Date;
}

export function createTestContext(options: TestContextOptions = {}): TestContext {
  const pool = createPool(testDatabaseUrl());
  const orm = createDb(pool);
  const base: AppDeps = {
    db: pool,
    orm,
    pairingKey: TEST_PAIRING_KEY,
    adminKey: TEST_ADMIN_KEY,
    // Sin límites de peticiones: los tests de límites los activan con `makeApp`.
    rateLimits: { auth: false, sync: false },
    ...(options.now ? { now: options.now } : {}),
  };
  const app = createApp(base);
  return {
    orm,
    app,
    makeApp: (over) => createApp({ ...base, ...over }),
    reset: async () => {
      await orm.execute(
        sql`TRUNCATE checkins, conflicts, idempotency_keys, scans, tickets, devices, gates, events RESTART IDENTITY CASCADE`,
      );
      await orm.execute(sql`ALTER SEQUENCE tickets_seq RESTART WITH 1`);
    },
    close: () => pool.end(),
  };
}
