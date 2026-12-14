import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Router } from "express";
import {
  SyncBatchSchema,
  importQrPublicKey,
  verifyQr,
  type ScanResult,
  type ScanStatus,
  type SyncBatch,
  type SyncResponse,
} from "@syncpulse/shared";
import { currentDevice, deviceAuth, type DeviceRow } from "./auth.js";
import type { Db } from "./db.js";
import { checkins, events, gates, idempotencyKeys, scans, tickets } from "./schema.js";
import { validateBody } from "./validate.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type Outcome =
  | { kind: "replayed"; response: SyncResponse }
  | { kind: "reused" }
  | { kind: "forbidden" }
  | { kind: "applied"; response: SyncResponse };

const requestHash = (batch: SyncBatch): string =>
  createHash("sha256").update(JSON.stringify(batch)).digest("hex");

function result(scanId: string, status: ScanStatus, reason?: string): ScanResult {
  return reason === undefined ? { scanId, status } : { scanId, status, reason };
}

async function processBatch(tx: Tx, device: DeviceRow, batch: SyncBatch): Promise<SyncResponse> {
  const [event] = await tx
    .select({ publicKey: events.publicKey })
    .from(events)
    .where(eq(events.id, device.eventId))
    .limit(1);
  if (!event) throw new Error(`evento ${device.eventId} no existe`);
  const publicKey = await importQrPublicKey(event.publicKey);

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
    (await tx.select().from(gates).where(eq(gates.eventId, device.eventId))).map((g) => [g.id, g]),
  );
  const ticketRows = new Map(
    (
      await tx
        .select()
        .from(tickets)
        .where(
          and(
            eq(tickets.eventId, device.eventId),
            inArray(tickets.id, [...new Set(batch.scans.map((s) => s.ticketId))]),
          ),
        )
    ).map((t) => [t.id, t]),
  );

  const results: ScanResult[] = [];
  for (const scan of batch.scans) {
    const prior = existing.get(scan.scanId);
    if (prior !== undefined) {
      results.push(result(scan.scanId, "REPLAY", prior));
      continue;
    }

    let status: ScanStatus = "REJECTED";
    let reason: string | undefined;
    let valid = false;
    const gate = gateRows.get(scan.gateId);
    const ticket = ticketRows.get(scan.ticketId);
    const qr = await verifyQr(scan.qr, publicKey, { expectedEventId: device.eventId });
    if (!qr.ok) reason = `bad_qr:${qr.reason}`;
    else if (qr.payload.ticketId !== scan.ticketId) reason = "bad_qr:ticket_mismatch";
    else if (!gate || (device.gateId !== null && device.gateId !== scan.gateId))
      reason = "wrong_gate";
    else if (!ticket) reason = "unknown_ticket";
    else if (gate.zone !== null && gate.zone !== ticket.zona) reason = "wrong_zone";
    else if (ticket.revokedAt) reason = "revoked";
    else valid = true;

    // El escaneo de una puerta inexistente no cabe en `scans` (FK): se guarda con la
    // puerta del dispositivo si la tiene; si no, solo queda en la respuesta del lote.
    const storedGate = gate ? scan.gateId : device.gateId;
    const insertScan = async (st: ScanStatus, why: string | undefined) => {
      if (storedGate === null) return;
      await tx.insert(scans).values({
        scanId: scan.scanId,
        eventId: device.eventId,
        deviceId: device.id,
        gateId: storedGate,
        ticketId: scan.ticketId,
        scannedAt: new Date(scan.scannedAt),
        hlc: scan.hlc,
        status: st,
        reason: why ?? null,
        batchId: batch.batchId,
      });
    };

    if (!valid) {
      await insertScan(status, reason);
      existing.set(scan.scanId, status);
      results.push(result(scan.scanId, status, reason));
      continue;
    }

    status = "ACCEPTED";
    await insertScan("ACCEPTED", undefined);
    const inserted = await tx
      .insert(checkins)
      .values({
        eventId: device.eventId,
        ticketId: scan.ticketId,
        gateId: scan.gateId,
        scanId: scan.scanId,
        slot: "entry",
        hlc: scan.hlc,
        checkedAt: new Date(scan.scannedAt),
      })
      .onConflictDoNothing({ target: [checkins.eventId, checkins.ticketId, checkins.slot] })
      .returning({ id: checkins.id });
    if (inserted.length === 0) {
      status = "DUPLICATE_LOST";
      await tx.update(scans).set({ status }).where(eq(scans.scanId, scan.scanId));
    }
    existing.set(scan.scanId, status);
    results.push(result(scan.scanId, status));
  }
  return { batchId: batch.batchId, results };
}

export function createSyncRouter(orm: Db): Router {
  const router = Router();

  router.post(
    "/sync/scans",
    deviceAuth(orm),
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
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${batch.batchId}::text, 0))`,
          );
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
          const response = await processBatch(tx, device, batch);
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
        next(err);
      }
    },
  );

  return router;
}
