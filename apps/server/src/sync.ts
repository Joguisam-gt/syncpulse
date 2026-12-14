import { createHash } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import {
  MAX_HLC_WALL_MS,
  SyncBatchSchema,
  formatHlc,
  importQrPublicKey,
  parseHlc,
  verifyQr,
  type ScanRecord,
  type ScanResult,
  type ScanStatus,
  type SyncBatch,
  type SyncResponse,
} from "@syncpulse/shared";
import { currentDevice, deviceAuth, type DeviceRow } from "./auth.js";
import type { Db } from "./db.js";
import { resolve, type EngineGate } from "./conflicts/engine.js";
import {
  checkins,
  conflicts,
  devices,
  events,
  gates,
  idempotencyKeys,
  scans,
  tickets,
} from "./schema.js";
import { validateBody } from "./validate.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Un desfase mayor que esto (en cualquier sentido) se considera un reloj roto: 400. */
export const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;
/** Antigüedad máxima de un escaneo respecto a `deviceTime` del lote; más vieja → `bad_time`. */
export const MAX_SCAN_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Adelanto máximo de un escaneo respecto a `deviceTime` del lote; más → `bad_time`. */
export const MAX_SCAN_AHEAD_MS = 5 * 60 * 1000;

type Outcome =
  | { kind: "replayed"; response: SyncResponse }
  | { kind: "reused" }
  | { kind: "forbidden" }
  | { kind: "skew" }
  | { kind: "applied"; response: SyncResponse };

const requestHash = (batch: SyncBatch): string =>
  createHash("sha256").update(JSON.stringify(batch)).digest("hex");

function result(scanId: string, status: ScanStatus, reason?: string): ScanResult {
  return reason === undefined ? { scanId, status } : { scanId, status, reason };
}

const lock = (tx: Tx, key: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`);

/** HLC con `wallMs` corregido por el desfase del dispositivo, acotado a [0, MAX_HLC_WALL_MS]. */
export function correctHlc(hlc: string, offsetMs: number): string {
  const parsed = parseHlc(hlc);
  if (!parsed) return hlc;
  const wallMs = Math.min(MAX_HLC_WALL_MS, Math.max(0, parsed.wallMs + offsetMs));
  return formatHlc({ ...parsed, wallMs });
}

/**
 * `scannedAt` y el `wallMs` del HLC deben caer en
 * [deviceTime − MAX_SCAN_AGE_MS, deviceTime + MAX_SCAN_AHEAD_MS] (reloj del dispositivo).
 */
export function scanTimeInRange(
  scan: Pick<ScanRecord, "scannedAt" | "hlc">,
  deviceMs: number,
): boolean {
  const min = deviceMs - MAX_SCAN_AGE_MS;
  const max = deviceMs + MAX_SCAN_AHEAD_MS;
  const inRange = (ms: number | undefined) => ms !== undefined && ms >= min && ms <= max;
  return inRange(Date.parse(scan.scannedAt)) && inRange(parseHlc(scan.hlc)?.wallMs);
}

type Pending =
  | { kind: "final"; result: ScanResult }
  | { kind: "candidate"; scan: ScanRecord }
  | { kind: "batch_replay"; scanId: string };

interface ScanRow {
  scanId: string;
  ticketId: string;
  gateId: string;
  hlc: string;
  correctedHlc: string;
  scannedAt: Date;
  status: ScanStatus;
  reason: string | null;
}

const sameSet = (a: string[], b: string[]): boolean =>
  a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);

async function processBatch(
  tx: Tx,
  device: DeviceRow,
  batch: SyncBatch,
  now: Date,
  offsetMs: number,
): Promise<SyncResponse> {
  const [event] = await tx
    .select({
      publicKey: events.publicKey,
      policy: events.policy,
      capacity: events.capacity,
      duplicateWindowS: events.duplicateWindowS,
    })
    .from(events)
    .where(eq(events.id, device.eventId))
    .limit(1);
  if (!event) throw new Error(`evento ${device.eventId} no existe`);
  const publicKey = await importQrPublicKey(event.publicKey);
  const eventId = device.eventId;
  const isCapacity = event.policy === "capacity";
  const deviceMs = Date.parse(batch.deviceTime);

  await tx
    .update(devices)
    .set({ clockOffsetMs: offsetMs, clockSyncedAt: now })
    .where(eq(devices.id, device.id));

  const scanIds = batch.scans.map((s) => s.scanId);
  const existing = new Map(
    (
      await tx
        .select({ scanId: scans.scanId, status: scans.status })
        .from(scans)
        .where(inArray(scans.scanId, scanIds))
    ).map((r) => [r.scanId, r.status]),
  );
  const gateRows = new Map(
    (await tx.select().from(gates).where(eq(gates.eventId, eventId))).map((g) => [g.id, g]),
  );
  const ticketRows = new Map(
    (
      await tx
        .select()
        .from(tickets)
        .where(
          and(
            eq(tickets.eventId, eventId),
            inArray(tickets.id, [...new Set(batch.scans.map((s) => s.ticketId))]),
          ),
        )
    ).map((t) => [t.id, t]),
  );

  // 1) Clasificación en memoria: REPLAY, REJECTED o candidato (válido para el motor).
  const pending: Pending[] = [];
  const rejected: { scan: ScanRecord; reason: string }[] = [];
  const seenInBatch = new Set<string>();
  for (const scan of batch.scans) {
    const prior = existing.get(scan.scanId);
    if (prior !== undefined) {
      pending.push({ kind: "final", result: result(scan.scanId, "REPLAY", prior) });
      continue;
    }
    if (seenInBatch.has(scan.scanId)) {
      pending.push({ kind: "batch_replay", scanId: scan.scanId });
      continue;
    }
    seenInBatch.add(scan.scanId);

    let reason: string | undefined = scanTimeInRange(scan, deviceMs) ? undefined : "bad_time";
    const gate = gateRows.get(scan.gateId);
    const ticket = ticketRows.get(scan.ticketId);
    if (reason === undefined) {
      const qr = await verifyQr(scan.qr, publicKey, { expectedEventId: eventId });
      if (!qr.ok) reason = `bad_qr:${qr.reason}`;
      else if (qr.payload.ticketId !== scan.ticketId) reason = "bad_qr:ticket_mismatch";
      else if (!gate || (device.gateId !== null && device.gateId !== scan.gateId))
        reason = "wrong_gate";
      else if (!ticket) reason = "unknown_ticket";
      else if (gate.zone !== null && gate.zone !== ticket.zona) reason = "wrong_zone";
      else if (event.policy === "checkpoints" && gate.checkpointOrder === null)
        reason = "not_checkpoint";
    }
    if (reason !== undefined) {
      rejected.push({ scan, reason });
      pending.push({ kind: "final", result: result(scan.scanId, "REJECTED", reason) });
    } else pending.push({ kind: "candidate", scan });
  }
  const candidates = pending.flatMap((p) => (p.kind === "candidate" ? [p.scan] : []));

  // 2) Locks consultivos: por boleto en orden ascendente, o uno por evento en `capacity`.
  if (candidates.length > 0) {
    if (isCapacity) await lock(tx, `cap:${eventId}`);
    else {
      for (const id of [...new Set(candidates.map((c) => c.ticketId))].sort())
        await lock(tx, `${eventId}:${id}`);
    }
  }

  // 3) Escaneos rechazados (nunca se recalculan). Puerta inexistente: ver nota de Fase 3.
  for (const { scan, reason } of rejected) {
    const storedGate = gateRows.has(scan.gateId) ? scan.gateId : device.gateId;
    if (storedGate === null) continue;
    await tx.insert(scans).values({
      scanId: scan.scanId,
      eventId,
      deviceId: device.id,
      gateId: storedGate,
      ticketId: scan.ticketId,
      scannedAt: new Date(scan.scannedAt),
      hlc: scan.hlc,
      clockOffsetMs: offsetMs,
      correctedHlc: correctHlc(scan.hlc, offsetMs),
      status: "REJECTED",
      reason,
      batchId: batch.batchId,
    });
  }

  // 4) Recalcular: todos los escaneos válidos de los boletos afectados (o del evento).
  const scopeIds = [...new Set(candidates.map((c) => c.ticketId))];
  const scanSelect = {
    scanId: scans.scanId,
    ticketId: scans.ticketId,
    gateId: scans.gateId,
    hlc: scans.hlc,
    correctedHlc: scans.correctedHlc,
    scannedAt: scans.scannedAt,
    status: scans.status,
    reason: scans.reason,
  };
  const storedScans: ScanRow[] =
    scopeIds.length === 0
      ? []
      : await tx
          .select(scanSelect)
          .from(scans)
          .where(
            and(
              eq(scans.eventId, eventId),
              ne(scans.status, "REJECTED"),
              isCapacity ? undefined : inArray(scans.ticketId, scopeIds),
            ),
          );
  const allScans = new Map<string, ScanRow>(storedScans.map((r) => [r.scanId, r]));
  const fresh: ScanRow[] = candidates.map((c) => ({
    scanId: c.scanId,
    ticketId: c.ticketId,
    gateId: c.gateId,
    hlc: c.hlc,
    correctedHlc: correctHlc(c.hlc, offsetMs),
    scannedAt: new Date(c.scannedAt),
    status: "ACCEPTED",
    reason: null,
  }));
  for (const r of fresh) allScans.set(r.scanId, r);
  const scopeTickets = isCapacity
    ? [...new Set([...allScans.values()].map((r) => r.ticketId))]
    : scopeIds;
  if (scopeTickets.length === 0) {
    return { batchId: batch.batchId, results: finish(pending, new Map()) };
  }

  const ticketList = await tx
    .select({ ticketId: tickets.id, revokedAt: tickets.revokedAt })
    .from(tickets)
    .where(
      and(eq(tickets.eventId, eventId), isCapacity ? undefined : inArray(tickets.id, scopeTickets)),
    );
  const engineGates: EngineGate[] = [...gateRows.values()].map((g) => ({
    id: g.id,
    zone: g.zone,
    direction: g.direction,
    checkpointOrder: g.checkpointOrder,
    capacity: g.capacity,
  }));
  const resolved = resolve({
    event: {
      policy: event.policy,
      duplicateWindowS: event.duplicateWindowS,
      capacity: event.capacity,
    },
    gates: engineGates,
    tickets: ticketList,
    scans: [...allScans.values()],
  });

  // 5) Escritura. Escaneos nuevos con su estado final; los previos solo si cambian.
  const outcomeOf = new Map(resolved.outcomes.map((o) => [o.scanId, o]));
  const newIds = new Set(fresh.map((r) => r.scanId));
  if (fresh.length > 0) {
    await tx.insert(scans).values(
      fresh.map((r) => {
        const o = outcomeOf.get(r.scanId);
        return {
          scanId: r.scanId,
          eventId,
          deviceId: device.id,
          gateId: r.gateId,
          ticketId: r.ticketId,
          scannedAt: r.scannedAt,
          hlc: r.hlc,
          clockOffsetMs: offsetMs,
          correctedHlc: r.correctedHlc,
          status: o?.status ?? "ACCEPTED",
          reason: o?.reason ?? null,
          batchId: batch.batchId,
        };
      }),
    );
  }
  for (const r of storedScans) {
    const o = outcomeOf.get(r.scanId);
    if (!o || newIds.has(r.scanId)) continue;
    if (o.status !== r.status || o.reason !== r.reason) {
      await tx
        .update(scans)
        .set({ status: o.status, reason: o.reason })
        .where(eq(scans.scanId, r.scanId));
    }
  }

  // Checkins: se reescriben solo los boletos cuyo conjunto deseado difiere del actual.
  const currentCheckins = await tx
    .select({
      ticketId: checkins.ticketId,
      scanId: checkins.scanId,
      gateId: checkins.gateId,
      slot: checkins.slot,
      correctedHlc: checkins.correctedHlc,
    })
    .from(checkins)
    .where(
      and(
        eq(checkins.eventId, eventId),
        isCapacity ? undefined : inArray(checkins.ticketId, scopeTickets),
      ),
    );
  const sig = (c: { slot: string; scanId: string; gateId: string; correctedHlc: string }) =>
    `${c.slot}|${c.scanId}|${c.gateId}|${c.correctedHlc}`;
  const groupSigs = (
    list: {
      ticketId: string;
      slot: string;
      scanId: string;
      gateId: string;
      correctedHlc: string;
    }[],
  ) => {
    const m = new Map<string, string[]>();
    for (const c of list) m.set(c.ticketId, [...(m.get(c.ticketId) ?? []), sig(c)]);
    return m;
  };
  const have = groupSigs(currentCheckins);
  const want = groupSigs(resolved.checkins);
  const changed = scopeTickets.filter((t) => !sameSet(have.get(t) ?? [], want.get(t) ?? []));
  if (changed.length > 0) {
    await tx
      .delete(checkins)
      .where(and(eq(checkins.eventId, eventId), inArray(checkins.ticketId, changed)));
    const changedSet = new Set(changed);
    const rows = resolved.checkins
      .filter((c) => changedSet.has(c.ticketId))
      .map((c) => {
        const sc = allScans.get(c.scanId);
        if (!sc) throw new Error(`escaneo ${c.scanId} desconocido`);
        return {
          eventId,
          ticketId: c.ticketId,
          gateId: c.gateId,
          scanId: c.scanId,
          slot: c.slot,
          hlc: sc.hlc,
          correctedHlc: c.correctedHlc,
          checkedAt: sc.scannedAt,
        };
      });
    if (rows.length > 0) await tx.insert(checkins).values(rows);
  }

  // Conflictos: se borran los abiertos que ya no se derivan; los resueltos no se tocan.
  const wanted = new Set(resolved.conflicts.map((c) => c.dedupeKey));
  const openConflicts = await tx
    .select({ id: conflicts.id, dedupeKey: conflicts.dedupeKey })
    .from(conflicts)
    .where(
      and(
        eq(conflicts.eventId, eventId),
        eq(conflicts.status, "open"),
        isCapacity ? undefined : inArray(conflicts.ticketId, scopeTickets),
      ),
    );
  const stale = openConflicts.filter((c) => !wanted.has(c.dedupeKey)).map((c) => c.id);
  if (stale.length > 0) await tx.delete(conflicts).where(inArray(conflicts.id, stale));
  if (resolved.conflicts.length > 0) {
    await tx
      .insert(conflicts)
      .values(
        resolved.conflicts.map((c) => ({
          eventId,
          ticketId: c.ticketId,
          kind: c.kind,
          scanIds: c.scanIds,
          dedupeKey: c.dedupeKey,
        })),
      )
      .onConflictDoNothing({ target: conflicts.dedupeKey });
  }

  return { batchId: batch.batchId, results: finish(pending, outcomeOf) };
}

/** Compone los resultados del lote con el estado final calculado por el motor. */
function finish(
  pending: Pending[],
  outcomeOf: Map<string, { status: ScanStatus; reason: string | null }>,
): ScanResult[] {
  const finalStatus = new Map<string, ScanStatus>();
  for (const p of pending) {
    if (p.kind === "final" && p.result.status !== "REPLAY")
      finalStatus.set(p.result.scanId, p.result.status);
    if (p.kind === "candidate") {
      finalStatus.set(p.scan.scanId, outcomeOf.get(p.scan.scanId)?.status ?? "ACCEPTED");
    }
  }
  return pending.map((p) => {
    if (p.kind === "final") return p.result;
    if (p.kind === "batch_replay") {
      return result(p.scanId, "REPLAY", finalStatus.get(p.scanId) ?? "ACCEPTED");
    }
    const o = outcomeOf.get(p.scan.scanId);
    return result(p.scan.scanId, o?.status ?? "ACCEPTED", o?.reason ?? undefined);
  });
}

/** Espera de lock o sentencia cortada por `lock_timeout`/`statement_timeout` (reintentable). */
function isDbTimeout(err: unknown): boolean {
  const codes = [err, (err as { cause?: unknown } | null)?.cause].map(
    (e) => (e as { code?: unknown } | null | undefined)?.code,
  );
  return codes.includes("55P03") || codes.includes("57014");
}

const noLimit: RequestHandler = (_req, _res, next) => {
  next();
};

export function createSyncRouter(
  orm: Db,
  now: () => Date = () => new Date(),
  limiter: RequestHandler = noLimit,
): Router {
  const router = Router();

  router.post(
    "/sync/scans",
    deviceAuth(orm),
    limiter,
    validateBody(SyncBatchSchema),
    async (req, res, next) => {
      try {
        const device = currentDevice(res);
        const batch = req.body as SyncBatch;
        if (batch.deviceId !== device.id) {
          res.status(403).json({ error: "forbidden" });
          return;
        }
        const key = req.header("idempotency-key");
        if (key === undefined || key === "") {
          res.status(400).json({ error: "idempotency_key_required" });
          return;
        }
        if (key !== batch.batchId) {
          res.status(400).json({ error: "idempotency_key_mismatch" });
          return;
        }

        const hash = requestHash(batch);
        const outcome = await orm.transaction(async (tx): Promise<Outcome> => {
          await lock(tx, batch.batchId);
          const [stored] = await tx
            .select()
            .from(idempotencyKeys)
            .where(eq(idempotencyKeys.batchId, batch.batchId))
            .limit(1);
          if (stored) {
            if (stored.deviceId !== device.id) return { kind: "forbidden" };
            if (stored.requestHash !== hash) return { kind: "reused" };
            return { kind: "replayed", response: stored.response as SyncResponse };
          }
          const at = now();
          const offsetMs = at.getTime() - Date.parse(batch.deviceTime);
          if (Math.abs(offsetMs) > MAX_CLOCK_SKEW_MS) return { kind: "skew" };
          const response = await processBatch(tx, device, batch, at, offsetMs);
          await tx.insert(idempotencyKeys).values({
            batchId: batch.batchId,
            deviceId: device.id,
            requestHash: hash,
            response,
          });
          return { kind: "applied", response };
        });

        switch (outcome.kind) {
          case "forbidden":
            res.status(403).json({ error: "forbidden" });
            return;
          case "skew":
            res.status(400).json({ error: "clock_skew_too_large" });
            return;
          case "reused":
            res.status(422).json({ error: "idempotency_key_reused" });
            return;
          case "replayed":
            res.set("Idempotent-Replay", "true").status(200).json(outcome.response);
            return;
          case "applied":
            res.status(200).json(outcome.response);
            return;
        }
      } catch (err) {
        // La transacción se deshizo entera: el dispositivo puede reintentar el mismo lote.
        if (isDbTimeout(err)) {
          res.set("Retry-After", "5").status(503).json({ error: "busy" });
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
