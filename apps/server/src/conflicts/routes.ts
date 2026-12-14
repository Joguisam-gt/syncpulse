import { and, eq, inArray } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import {
  ConflictQuerySchema,
  ResolveConflictRequestSchema,
  type Conflict,
  type ConflictList,
  type ResolveConflictRequest,
} from "@syncpulse/shared";
import { safeEqual } from "../auth.js";
import type { Db } from "../db.js";
import { conflicts, scans } from "../schema.js";
import { parsedQuery, validateBody, validateQuery } from "../validate.js";

export interface ConflictsDeps {
  orm: Db;
  adminKey: string | undefined;
  now: () => Date;
  /** Limitador de intentos fallidos por IP; va antes de `adminAuth`. */
  authLimiter: RequestHandler;
}

const BEARER = /^Bearer (.+)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `Authorization: Bearer <ADMIN_KEY>`; sin clave configurada → 503, mala → 401. */
export function adminAuth(adminKey: string | undefined): RequestHandler {
  return (req, res, next) => {
    if (!adminKey) {
      res.status(503).json({ error: "admin_disabled" });
      return;
    }
    const token = BEARER.exec(req.header("authorization") ?? "")?.[1];
    if (token === undefined || !safeEqual(token, adminKey)) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
}

type ConflictRow = typeof conflicts.$inferSelect;

async function toConflicts(orm: Db, rows: ConflictRow[]): Promise<Conflict[]> {
  const ids = [...new Set(rows.flatMap((r) => r.scanIds))];
  const scanRows =
    ids.length === 0 ? [] : await orm.select().from(scans).where(inArray(scans.scanId, ids));
  const byId = new Map(scanRows.map((s) => [s.scanId, s]));
  return rows.map((r) => ({
    id: r.id,
    eventId: r.eventId,
    ticketId: r.ticketId,
    kind: r.kind,
    status: r.status,
    scans: r.scanIds.flatMap((id) => {
      const s = byId.get(id);
      return s
        ? [
            {
              scanId: s.scanId,
              gateId: s.gateId,
              deviceId: s.deviceId,
              scannedAt: s.scannedAt.toISOString(),
              correctedHlc: s.correctedHlc,
              status: s.status,
            },
          ]
        : [];
    }),
    resolution: r.resolution as Conflict["resolution"],
    createdAt: r.createdAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
  }));
}

export function createConflictsRouter({ orm, adminKey, now, authLimiter }: ConflictsDeps): Router {
  const router = Router();
  const auth = adminAuth(adminKey);

  router.get(
    "/events/:id/conflicts",
    authLimiter,
    auth,
    validateQuery(ConflictQuerySchema),
    async (req, res, next) => {
      try {
        const eventId = req.params["id"];
        const { status } = parsedQuery(ConflictQuerySchema, res);
        const rows = await orm
          .select()
          .from(conflicts)
          .where(
            and(
              eq(conflicts.eventId, eventId),
              status === "all" ? undefined : eq(conflicts.status, status),
            ),
          )
          .orderBy(conflicts.createdAt, conflicts.id);
        const body: ConflictList = { eventId, conflicts: await toConflicts(orm, rows) };
        res.set("Cache-Control", "no-store").json(body);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    "/conflicts/:id/resolve",
    authLimiter,
    auth,
    validateBody(ResolveConflictRequestSchema),
    async (req, res, next) => {
      try {
        const id = req.params["id"];
        const body = req.body as ResolveConflictRequest;
        if (!UUID.test(id)) {
          res.status(404).json({ error: "conflict_not_found" });
          return;
        }
        const resolution = {
          decision: body.decision,
          ...(body.note === undefined ? {} : { note: body.note }),
        };
        const [updated] = await orm
          .update(conflicts)
          .set({ status: "resolved", resolution, resolvedAt: now() })
          .where(and(eq(conflicts.id, id), eq(conflicts.status, "open")))
          .returning();
        if (!updated) {
          const [exists] = await orm
            .select({ id: conflicts.id })
            .from(conflicts)
            .where(eq(conflicts.id, id))
            .limit(1);
          if (exists) res.status(409).json({ error: "already_resolved" });
          else res.status(404).json({ error: "conflict_not_found" });
          return;
        }
        const [out] = await toConflicts(orm, [updated]);
        res.json(out);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
