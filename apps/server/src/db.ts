import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

/** Lo mínimo que la app necesita de la BD; permite inyectar un doble en tests. */
export interface Queryable {
  query: (sql: string) => Promise<unknown>;
}

/** Límites de tiempo por sesión de Postgres (ms); se envían al abrir cada conexión. */
export interface PoolTimeouts {
  /** Corta cualquier sentencia que tarde más (`statement_timeout`). */
  statementTimeoutMs: number;
  /**
   * Máxima espera por un lock (`lock_timeout`), también los consultivos del sync: si vence,
   * el sync responde 503 `busy` y el dispositivo reintenta el lote (es idempotente).
   */
  lockTimeoutMs: number;
  /** Cierra sesiones con una transacción abierta e inactiva (`idle_in_transaction_session_timeout`). */
  idleInTransactionMs: number;
}

export const DEFAULT_POOL_TIMEOUTS: PoolTimeouts = {
  statementTimeoutMs: 10_000,
  lockTimeoutMs: 5_000,
  idleInTransactionMs: 15_000,
};

export function createPool(
  connectionString: string,
  timeouts: Partial<PoolTimeouts> = {},
): pg.Pool {
  const t = { ...DEFAULT_POOL_TIMEOUTS, ...timeouts };
  return new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 2_000,
    statement_timeout: t.statementTimeoutMs,
    lock_timeout: t.lockTimeoutMs,
    idle_in_transaction_session_timeout: t.idleInTransactionMs,
  });
}

export function createDb(pool: pg.Pool) {
  return drizzle(pool, { schema });
}
export type Db = ReturnType<typeof createDb>;

export async function isDbUp(db: Queryable): Promise<boolean> {
  try {
    await db.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
