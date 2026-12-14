import type { AddressInfo } from "node:net";
import { sql } from "drizzle-orm";
import {
  createApp,
  createDb,
  createPool,
  migrationsFolder,
  runMigrations,
  type Db,
} from "@syncpulse/server";

export const ADMIN_KEY = "sim-admin-key";
const PAIRING_KEY = "sim-pairing-key";

/** Día del evento simulado (UTC). `at(8, 2, 10)` = 08:02:10. */
export const at = (h: number, m = 0, s = 0): number => Date.UTC(2026, 4, 1, h, m, s);

/** BD del simulador: `DEMO_DATABASE_URL` o `DATABASE_URL` con `_demo` en el nombre. */
export function demoDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  const explicit = env["DEMO_DATABASE_URL"];
  if (explicit) return explicit;
  const base = env["DATABASE_URL"];
  if (!base) throw new Error("Falta DATABASE_URL (copia .env.example a .env).");
  const url = new URL(base);
  url.pathname = `${url.pathname}_demo`;
  return url.toString();
}

export interface HttpResult {
  status: number;
  headers: Headers;
  /** Cuerpo tal cual (para comparar respuestas idénticas). */
  text: string;
  /** Cuerpo JSON, o `undefined` si no lo era. */
  body: unknown;
}

export interface RequestOptions {
  token?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

/** Entorno de simulación: BD propia, servidor real en un puerto libre y reloj virtual. */
export interface World {
  orm: Db;
  baseUrl: string;
  databaseUrl: string;
  /** Hora virtual (ms); también es el reloj del servidor. */
  nowMs: () => number;
  setNow: (ms: number) => void;
  request: (method: string, path: string, options?: RequestOptions) => Promise<HttpResult>;
  /** Petición con la clave de supervisor. */
  admin: (method: string, path: string, body?: unknown) => Promise<HttpResult>;
  /** Vacía todas las tablas de datos y devuelve el reloj virtual a las 7:00. */
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

/** Crea la BD si falta y aplica las migraciones (idempotente). */
async function ensureDatabase(databaseUrl: string): Promise<void> {
  const url = new URL(databaseUrl);
  const dbName = decodeURIComponent(url.pathname.slice(1));
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const adminPool = createPool(adminUrl.toString());
  try {
    const found = await adminPool.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (found.rowCount === 0)
      await adminPool.query(`CREATE DATABASE "${dbName.replace(/"/g, '""')}"`);
  } finally {
    await adminPool.end();
  }
  const pool = createPool(databaseUrl);
  try {
    await runMigrations(createDb(pool), migrationsFolder());
  } finally {
    await pool.end();
  }
}

export async function createWorld(options: { databaseUrl?: string } = {}): Promise<World> {
  const databaseUrl = options.databaseUrl ?? demoDatabaseUrl();
  await ensureDatabase(databaseUrl);

  const pool = createPool(databaseUrl);
  const orm = createDb(pool);
  let clock = at(7);
  const app = createApp({
    db: pool,
    orm,
    adminKey: ADMIN_KEY,
    pairingKey: PAIRING_KEY,
    now: () => new Date(clock),
    // Reloj virtual: los límites por minuto real cortarían las simulaciones aceleradas.
    rateLimits: { auth: false, sync: false },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const s = app.listen(0, "127.0.0.1", () => {
      resolve(s);
    });
    s.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  const request: World["request"] = async (method, path, opts = {}) => {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.token !== undefined) headers["Authorization"] = `Bearer ${opts.token}`;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(baseUrl + path, {
      method,
      headers,
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    });
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    return { status: res.status, headers: res.headers, text, body };
  };

  return {
    orm,
    baseUrl,
    databaseUrl,
    nowMs: () => clock,
    setNow: (ms) => {
      clock = ms;
    },
    request,
    admin: (method, path, body) =>
      request(method, path, { token: ADMIN_KEY, ...(body === undefined ? {} : { body }) }),
    reset: async () => {
      clock = at(7); // cada escenario empieza a las 7:00 virtuales
      await orm.execute(
        sql`TRUNCATE checkins, conflicts, idempotency_keys, scans, tickets, devices, gates, events RESTART IDENTITY CASCADE`,
      );
      await orm.execute(sql`ALTER SEQUENCE tickets_seq RESTART WITH 1`);
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      await pool.end();
    },
  };
}
