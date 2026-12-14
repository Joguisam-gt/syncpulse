/**
 * Creación de la app a partir de variables de entorno, compartida por `index.ts` (servidor
 * con puerto) y por la función serverless de Vercel (`api/index.ts`). No abre puertos.
 */
import type { Express } from "express";
import type pg from "pg";
import { createApp } from "./app.js";
import { parseTrustProxy, productionSecretErrors, type Env } from "./config.js";
import { createDb, createPool, DEFAULT_POOL_MAX } from "./db.js";

export interface AppFromEnv {
  app: Express;
  pool: pg.Pool;
}

/** `DB_POOL_MAX` → entero ≥ 1; sin definir, 10. Un valor inválido es un error de configuración. */
export function parsePoolMax(value: string | undefined): number {
  const v = value?.trim() ?? "";
  if (v === "") return DEFAULT_POOL_MAX;
  if (!/^\d+$/.test(v) || Number(v) < 1) {
    throw new Error(`DB_POOL_MAX debe ser un entero >= 1 (recibido "${v}").`);
  }
  return Number(v);
}

/**
 * ¿Enviar statement_timeout & co. como parámetros de conexión? `DB_SESSION_TIMEOUTS=on|off`
 * lo fuerza; si no, se desactivan con el pooler de Neon (host con `-pooler`), que usa
 * PgBouncer y puede rechazar parámetros de arranque no soportados.
 */
export function useSessionTimeouts(databaseUrl: string, env: Env): boolean {
  const forced = env["DB_SESSION_TIMEOUTS"]?.trim().toLowerCase();
  if (forced === "on") return true;
  if (forced === "off") return false;
  return !/-pooler[.:/]/.test(databaseUrl);
}

/** Valida el entorno y crea pool + app. Lanza `Error` con un mensaje claro si algo falta. */
export function createAppFromEnv(env: Env = process.env): AppFromEnv {
  const secretErrors = productionSecretErrors(env);
  if (secretErrors.length > 0) {
    throw new Error(`Configuración insegura para producción:\n- ${secretErrors.join("\n- ")}`);
  }
  const databaseUrl = env["DATABASE_URL"];
  if (!databaseUrl) {
    throw new Error("Falta DATABASE_URL (copia .env.example a .env).");
  }
  const pool = createPool(
    databaseUrl,
    {},
    {
      max: parsePoolMax(env["DB_POOL_MAX"]),
      sessionTimeouts: useSessionTimeouts(databaseUrl, env),
    },
  );
  const app = createApp({
    db: pool,
    orm: createDb(pool),
    pairingKey: env["PAIRING_KEY"],
    adminKey: env["ADMIN_KEY"],
    webOrigin: env["WEB_ORIGIN"],
    trustProxy: parseTrustProxy(env["TRUST_PROXY"]),
  });
  return { app, pool };
}
