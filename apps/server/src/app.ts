import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import helmet from "helmet";
import { API_VERSION } from "@syncpulse/shared";
import { isDbUp, type Db, type Queryable } from "./db.js";
import { authLimiter, syncLimiter, type RateLimits } from "./rate-limit.js";
import { createApiRouter } from "./routes.js";

export interface AppDeps {
  db: Queryable;
  /** Drizzle; si falta, solo se monta `/health`. */
  orm?: Db;
  /** Clave de pareo de dispositivos (`PAIRING_KEY`). */
  pairingKey?: string | undefined;
  /** Clave de supervisor (`ADMIN_KEY`) para las rutas de conflictos. */
  adminKey?: string | undefined;
  /** Reloj inyectable (desfase de dispositivos, `resolved_at`); por defecto la hora real. */
  now?: (() => Date) | undefined;
  /** Origen web permitido (`WEB_ORIGIN`); sin él no se emiten cabeceras CORS. */
  webOrigin?: string | undefined;
  /** Límites de peticiones; por defecto `DEFAULT_RATE_LIMITS`, `false` desactiva cada uno. */
  rateLimits?: RateLimits | undefined;
  /** Valor de `trust proxy` de Express (`TRUST_PROXY`); por defecto desactivado. */
  trustProxy?: boolean | number | string | undefined;
}

/** CORS mínimo para un único origen (incluye preflight). */
function corsFor(origin: string): RequestHandler {
  return (req, res, next) => {
    res.append("Vary", "Origin");
    if (req.headers.origin === origin) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Access-Control-Expose-Headers", "Idempotent-Replay");
      if (req.method === "OPTIONS") {
        res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key");
        res.set("Access-Control-Max-Age", "600");
        res.status(204).end();
        return;
      }
    }
    next();
  };
}

function errorStatus(err: unknown): number {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 600 ? status : 500;
}

/** Código fijo para el cliente: nunca se devuelve `err.message` (puede filtrar detalles). */
function errorCode(err: unknown): string {
  const status = errorStatus(err);
  if (status >= 500) {
    console.error(err);
    return "internal_error";
  }
  if ((err as { type?: unknown } | null)?.type === "entity.parse.failed") return "invalid_json";
  if (status === 413) return "payload_too_large";
  return "bad_request";
}

export function createApp({
  db,
  orm,
  pairingKey,
  adminKey,
  now,
  webOrigin,
  rateLimits = {},
  trustProxy = false,
}: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxy);
  app.use(helmet());
  if (webOrigin) app.use(corsFor(webOrigin));
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", async (_req, res) => {
    const up = await isDbUp(db);
    res.status(up ? 200 : 503).json({ status: "ok", db: up ? "up" : "down", api: API_VERSION });
  });

  if (orm) {
    app.use(
      `/api/${API_VERSION}`,
      createApiRouter({
        orm,
        pairingKey,
        adminKey,
        now,
        authLimiter: authLimiter(rateLimits.auth),
        syncLimiter: syncLimiter(rateLimits.sync),
      }),
    );
  }

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    res.status(errorStatus(err)).json({ error: errorCode(err) });
  };
  app.use(errorHandler);

  return app;
}
