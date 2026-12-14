import { eq, sql } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import {
  CONFLICT_KINDS,
  SCAN_STATUSES,
  type ConflictKind,
  type EventStats,
  type GateDirection,
  type ScanStatus,
} from "@syncpulse/shared";
import type { Db } from "./db.js";
import { adminAuth } from "./conflicts/routes.js";
import { devices, events } from "./schema.js";

export interface StatsDeps {
  orm: Db;
  adminKey: string | undefined;
  now: () => Date;
  /** Limitador de intentos fallidos por IP; va antes de `adminAuth`. */
  authLimiter: RequestHandler;
}

const zeroed = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

/** Todo sale de SQL agregado: no se cargan filas por escaneo ni por checkin. */
export async function computeStats(
  orm: Db,
  event: typeof events.$inferSelect,
  now: Date,
): Promise<EventStats> {
  const id = event.id;
  const [ticketsQ, scansQ, checkinsQ, conflictsQ, gatesQ, perMinuteQ, deviceRows] =
    await Promise.all([
      orm.execute<{
        total: number;
        valid: number;
        revoked: number;
        admitted: number;
        pending: number;
      }>(sql`
        SELECT count(*)::int AS total,
               (count(*) FILTER (WHERE t.revoked_at IS NULL))::int AS valid,
               (count(*) FILTER (WHERE t.revoked_at IS NOT NULL))::int AS revoked,
               (count(*) FILTER (WHERE EXISTS (
                  SELECT 1 FROM checkins c WHERE c.event_id = t.event_id AND c.ticket_id = t.id)))::int AS admitted,
               (count(*) FILTER (WHERE t.revoked_at IS NULL AND NOT EXISTS (
                  SELECT 1 FROM checkins c WHERE c.event_id = t.event_id AND c.ticket_id = t.id)))::int AS pending
        FROM tickets t WHERE t.event_id = ${id}`),
      orm.execute<{ status: ScanStatus; n: number }>(sql`
        SELECT status, count(*)::int AS n FROM scans WHERE event_id = ${id} GROUP BY status`),
      orm.execute<{ total: number; ins: number; outs: number }>(sql`
        SELECT count(*)::int AS total,
               (count(*) FILTER (WHERE slot LIKE 'in:%'))::int AS ins,
               (count(*) FILTER (WHERE slot LIKE 'out:%'))::int AS outs
        FROM checkins WHERE event_id = ${id}`),
      orm.execute<{ status: "open" | "resolved"; kind: ConflictKind; n: number }>(sql`
        SELECT status, kind, count(*)::int AS n FROM conflicts WHERE event_id = ${id} GROUP BY status, kind`),
      orm.execute<{
        id: string;
        name: string;
        direction: GateDirection | null;
        accepted: number;
        flagged: number;
        duplicate_lost: number;
        rejected: number;
      }>(sql`
        SELECT g.id, g.name, g.direction,
               (count(s.scan_id) FILTER (WHERE s.status = 'ACCEPTED'))::int AS accepted,
               (count(s.scan_id) FILTER (WHERE s.status = 'FLAGGED'))::int AS flagged,
               (count(s.scan_id) FILTER (WHERE s.status = 'DUPLICATE_LOST'))::int AS duplicate_lost,
               (count(s.scan_id) FILTER (WHERE s.status = 'REJECTED'))::int AS rejected
        FROM gates g LEFT JOIN scans s ON s.gate_id = g.id
        WHERE g.event_id = ${id} GROUP BY g.id ORDER BY g.id`),
      // Minuto de la hora corregida: los 13 primeros dígitos del HLC son el wallMs.
      orm.execute<{ gate_id: string; minute_ms: string; n: number }>(sql`
        SELECT gate_id,
               ((substr(corrected_hlc, 1, 13)::bigint / 60000) * 60000)::text AS minute_ms,
               count(*)::int AS n
        FROM checkins WHERE event_id = ${id} GROUP BY 1, 2 ORDER BY 1`),
      orm.select().from(devices).where(eq(devices.eventId, id)).orderBy(devices.id),
    ]);

  const t = ticketsQ.rows[0] ?? { total: 0, valid: 0, revoked: 0, admitted: 0, pending: 0 };
  const byStatus = zeroed(SCAN_STATUSES);
  for (const r of scansQ.rows) byStatus[r.status] = r.n;
  const c = checkinsQ.rows[0] ?? { total: 0, ins: 0, outs: 0 };
  const byKind = zeroed(CONFLICT_KINDS);
  let open = 0;
  let resolved = 0;
  for (const r of conflictsQ.rows) {
    byKind[r.kind] += r.n;
    if (r.status === "open") open += r.n;
    else resolved += r.n;
  }
  const minutes = new Map<string, { minute: string; count: number }[]>();
  for (const r of perMinuteQ.rows) {
    const list = minutes.get(r.gate_id) ?? [];
    list.push({ minute: new Date(Number(r.minute_ms)).toISOString(), count: r.n });
    minutes.set(r.gate_id, list);
  }

  for (const list of minutes.values()) list.sort((a, b) => a.minute.localeCompare(b.minute));

  return {
    eventId: id,
    policy: event.policy,
    generatedAt: now.toISOString(),
    tickets: t,
    scans: { total: Object.values(byStatus).reduce((a, b) => a + b, 0), byStatus },
    checkins: c.total,
    conflicts: { open, resolved, byKind },
    capacity: {
      event: event.capacity,
      inside: event.policy === "entry_exit" ? c.ins - c.outs : null,
    },
    gates: gatesQ.rows.map((g) => ({
      gateId: g.id,
      name: g.name,
      direction: g.direction,
      accepted: g.accepted,
      flagged: g.flagged,
      duplicateLost: g.duplicate_lost,
      rejected: g.rejected,
      perMinute: minutes.get(g.id) ?? [],
    })),
    devices: deviceRows.map((d) => ({
      deviceId: d.id,
      gateId: d.gateId,
      revoked: d.revokedAt !== null,
      lastSyncAt: d.clockSyncedAt?.toISOString() ?? null,
      clockOffsetMs: d.clockOffsetMs,
    })),
  };
}

export function createStatsRouter({ orm, adminKey, now, authLimiter }: StatsDeps): Router {
  const router = Router();

  router.get("/events/:id/stats", authLimiter, adminAuth(adminKey), async (req, res, next) => {
    try {
      const [event] = await orm
        .select()
        .from(events)
        .where(eq(events.id, req.params["id"]))
        .limit(1);
      if (!event) {
        res.status(404).json({ error: "event_not_found" });
        return;
      }
      res.set("Cache-Control", "no-store").json(await computeStats(orm, event, now()));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
