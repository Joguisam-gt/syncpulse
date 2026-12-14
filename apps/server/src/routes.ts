import { randomUUID } from "node:crypto";
import { and, asc, eq, gt } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import {
  ManifestQuerySchema,
  PairRequestSchema,
  type Manifest,
  type PairRequest,
  type PairResponse,
} from "@syncpulse/shared";
import { currentDevice, deviceAuth, generateDeviceToken, hashToken, safeEqual } from "./auth.js";
import type { Db } from "./db.js";
import { devices, events, gates, tickets } from "./schema.js";
import { createConflictsRouter } from "./conflicts/routes.js";
import { createStatsRouter } from "./stats.js";
import { createSyncRouter } from "./sync.js";
import { parsedQuery, validateBody, validateQuery } from "./validate.js";

export interface RouteDeps {
  orm: Db;
  /** Clave de pareo; sin ella `POST /devices/pair` responde 503. */
  pairingKey?: string | undefined;
  /** Clave de supervisor (`ADMIN_KEY`); sin ella las rutas de conflictos responden 503. */
  adminKey?: string | undefined;
  /** Reloj inyectable (tests). */
  now?: (() => Date) | undefined;
  /** Limitador de intentos fallidos por IP (pareo y supervisor); por defecto ninguno. */
  authLimiter?: RequestHandler | undefined;
  /** Limitador de lotes por dispositivo en `POST /sync/scans`; por defecto ninguno. */
  syncLimiter?: RequestHandler | undefined;
}

const noLimit: RequestHandler = (_req, _res, next) => {
  next();
};

export function createApiRouter({
  orm,
  pairingKey,
  adminKey,
  now = () => new Date(),
  authLimiter = noLimit,
  syncLimiter = noLimit,
}: RouteDeps): Router {
  const router = Router();

  router.post(
    "/devices/pair",
    authLimiter,
    validateBody(PairRequestSchema),
    async (req, res, next) => {
      try {
        if (!pairingKey) {
          res.status(503).json({ error: "pairing_disabled" });
          return;
        }
        const body = req.body as PairRequest;
        if (!safeEqual(body.pairingKey, pairingKey)) {
          res.status(401).json({ error: "invalid_pairing_key" });
          return;
        }
        if (body.gateId !== undefined) {
          const [gate] = await orm
            .select({ id: gates.id })
            .from(gates)
            .where(and(eq(gates.id, body.gateId), eq(gates.eventId, body.eventId)))
            .limit(1);
          if (!gate) {
            res.status(404).json({ error: "gate_not_found" });
            return;
          }
        }
        const token = generateDeviceToken();
        const deviceId = randomUUID();
        try {
          await orm.insert(devices).values({
            id: deviceId,
            eventId: body.eventId,
            gateId: body.gateId ?? null,
            name: body.name,
            tokenHash: hashToken(token),
          });
        } catch (err) {
          // 23503 = foreign_key_violation: el evento no existe.
          if ((err as { cause?: { code?: string } }).cause?.code === "23503") {
            res.status(404).json({ error: "event_not_found" });
            return;
          }
          throw err;
        }
        const out: PairResponse = {
          deviceId,
          eventId: body.eventId,
          gateId: body.gateId ?? null,
          token,
        };
        res.status(201).set("Cache-Control", "no-store").json(out);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/events/:id/manifest",
    deviceAuth(orm),
    validateQuery(ManifestQuerySchema),
    async (req, res, next) => {
      try {
        const eventId = req.params["id"];
        if (currentDevice(res).eventId !== eventId) {
          res.status(403).json({ error: "forbidden" });
          return;
        }
        const { since } = parsedQuery(ManifestQuerySchema, res);
        const [event] = await orm.select().from(events).where(eq(events.id, eventId)).limit(1);
        if (!event) {
          res.status(404).json({ error: "not_found" });
          return;
        }
        const deviceGateId = currentDevice(res).gateId;
        const [gate] = deviceGateId
          ? await orm.select().from(gates).where(eq(gates.id, deviceGateId)).limit(1)
          : [];
        const cursor = since ?? "0";
        const rows = await orm
          .select()
          .from(tickets)
          .where(and(eq(tickets.eventId, eventId), gt(tickets.updatedSeq, BigInt(cursor))))
          .orderBy(asc(tickets.updatedSeq));
        const last = rows.at(-1);
        const body: Manifest = {
          eventId,
          publicKey: event.publicKey,
          policy: event.policy,
          gate: gate
            ? { gateId: gate.id, zone: gate.zone, direction: gate.direction ?? "in" }
            : null,
          cursor,
          nextCursor: last ? last.updatedSeq.toString() : cursor,
          tickets: rows.map((t) => ({
            ticketId: t.id,
            zona: t.zona,
            status: t.revokedAt ? "revoked" : "valid",
            updatedAt: t.updatedAt.toISOString(),
          })),
        };
        res.set("Cache-Control", "no-store").json(body);
      } catch (err) {
        next(err);
      }
    },
  );

  router.use(createSyncRouter(orm, now, syncLimiter));
  router.use(createConflictsRouter({ orm, adminKey, now, authLimiter }));
  router.use(createStatsRouter({ orm, adminKey, now, authLimiter }));

  return router;
}
