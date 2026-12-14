import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

/** Lo mínimo que la app necesita de la BD; permite inyectar un doble en tests. */
export interface Queryable {
  query: (sql: string) => Promise<unknown>;
}

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 2_000 });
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
