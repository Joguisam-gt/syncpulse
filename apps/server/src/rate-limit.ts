import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { currentDevice } from "./auth.js";

export interface LimitOptions {
  /** Ventana en ms. */
  windowMs: number;
  /** Peticiones contadas permitidas por ventana. */
  limit: number;
}

/** Límites inyectables en `createApp`; `false` desactiva ese limitador. */
export interface RateLimits {
  /** Intentos fallidos (401) por IP en pareo y rutas de supervisor. */
  auth?: LimitOptions | false;
  /** Lotes por dispositivo autenticado en `POST /sync/scans`. */
  sync?: LimitOptions | false;
}

export const DEFAULT_RATE_LIMITS: Required<RateLimits> = {
  auth: { windowMs: 15 * 60_000, limit: 10 },
  sync: { windowMs: 60_000, limit: 60 },
};

const passThrough: RequestHandler = (_req, _res, next) => {
  next();
};

/**
 * Limitador por IP de credenciales (`PAIRING_KEY`, `ADMIN_KEY`): solo cuentan las respuestas
 * 401; al superar el límite responde 429 `too_many_attempts` (también con la clave buena)
 * hasta que vence la ventana. La IP sale de `req.ip`, que depende de `trust proxy`.
 */
export function authLimiter(options: LimitOptions | false | undefined): RequestHandler {
  const opts = options === undefined ? DEFAULT_RATE_LIMITS.auth : options;
  if (opts === false) return passThrough;
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 401,
    handler: (_req, res) => {
      res.status(429).json({ error: "too_many_attempts" });
    },
  });
}

/**
 * Limitador de lotes por dispositivo (clave = id del dispositivo autenticado, así que va
 * después de `deviceAuth`). Cuenta todos los lotes; al superar el límite responde 429
 * `rate_limited` con `Retry-After` y el dispositivo reintenta el mismo lote más tarde.
 */
export function syncLimiter(options: LimitOptions | false | undefined): RequestHandler {
  const opts = options === undefined ? DEFAULT_RATE_LIMITS.sync : options;
  if (opts === false) return passThrough;
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (_req, res) => `device:${currentDevice(res).id}`,
    handler: (_req, res) => {
      res.status(429).json({ error: "rate_limited" });
    },
  });
}
