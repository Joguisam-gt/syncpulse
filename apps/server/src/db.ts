import pg from "pg";

/** Lo mínimo que la app necesita de la BD; permite inyectar un doble en tests. */
export interface Queryable {
  query: (sql: string) => Promise<unknown>;
}

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 2_000 });
}

export async function isDbUp(db: Queryable): Promise<boolean> {
  try {
    await db.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
