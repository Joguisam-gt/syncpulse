import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { formatHlc, type SyncBatch } from "@syncpulse/shared";
import { createApp } from "../src/app.js";
import { createDb, createPool } from "../src/db.js";
import { seedDatabase, seedDeviceToken, seedTicketId, type SeedResult } from "../src/seed.js";
import { createTestContext, hasDb, testDatabaseUrl } from "./helpers/db.js";
import { uuidv7 } from "./helpers/uuid.js";

const GATE_OF: Record<string, string> = { "dev-a": "gate-a", "dev-b": "gate-b" };

describe.skipIf(!hasDb)("límites del sync y de la BD", () => {
  const ctx = createTestContext();
  let seed: SeedResult;
  let n = 0;
  beforeEach(async () => {
    await ctx.reset();
    seed = await seedDatabase(ctx.orm, { tickets: 20, vipEvery: 0 });
  });
  afterAll(ctx.close);

  function batchOf(deviceId: string): SyncBatch {
    const nowMs = Date.now();
    const ticket = (n++ % 19) + 1;
    return {
      batchId: randomUUID(),
      deviceId,
      deviceTime: new Date(nowMs).toISOString(),
      hlc: formatHlc({ wallMs: nowMs, counter: 0, nodeId: deviceId }),
      scans: [
        {
          scanId: uuidv7(nowMs),
          deviceId,
          gateId: GATE_OF[deviceId] ?? "gate-a",
          ticketId: seedTicketId(ticket),
          qr: seed.qrs[ticket - 1]?.qr ?? "",
          scannedAt: new Date(nowMs).toISOString(),
          hlc: formatHlc({ wallMs: nowMs, counter: 0, nodeId: deviceId }),
        },
      ],
    };
  }
  const post = (app: ReturnType<typeof ctx.makeApp>, b: SyncBatch) =>
    request(app)
      .post("/api/v1/sync/scans")
      .set("Authorization", `Bearer ${seedDeviceToken(b.deviceId)}`)
      .set("Idempotency-Key", b.batchId)
      .send(b);

  it("rate limit por dispositivo: 429 rate_limited con Retry-After; otro dispositivo sigue", async () => {
    const app = ctx.makeApp({ rateLimits: { sync: { windowMs: 60_000, limit: 2 } } });
    expect((await post(app, batchOf("dev-a"))).status).toBe(200);
    expect((await post(app, batchOf("dev-a"))).status).toBe(200);
    const blocked = await post(app, batchOf("dev-a"));
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "rate_limited" });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect((await post(app, batchOf("dev-b"))).status).toBe(200);
  });

  it("sin token no consume el límite del dispositivo (401 antes del limitador)", async () => {
    const app = ctx.makeApp({ rateLimits: { sync: { windowMs: 60_000, limit: 1 } } });
    const b = batchOf("dev-a");
    expect((await request(app).post("/api/v1/sync/scans").send(b)).status).toBe(401);
    expect((await post(app, b)).status).toBe(200);
  });

  it("el pool fija statement_timeout, lock_timeout e idle_in_transaction_session_timeout", async () => {
    const pool = createPool(testDatabaseUrl());
    try {
      const show = async (name: string) =>
        ((await pool.query(`SHOW ${name}`)).rows[0] as Record<string, string>)[name];
      expect(await show("statement_timeout")).toBe("10s");
      expect(await show("lock_timeout")).toBe("5s");
      expect(await show("idle_in_transaction_session_timeout")).toBe("15s");
    } finally {
      await pool.end();
    }
  });

  it("el lock consultivo del lote sigue serializando; si la espera vence → 503 busy y reintento OK", async () => {
    const pool = createPool(testDatabaseUrl(), { lockTimeoutMs: 300 });
    const holder = createPool(testDatabaseUrl());
    const client = await holder.connect();
    try {
      const app = createApp({ db: pool, orm: createDb(pool) });
      const b = batchOf("dev-a");
      await client.query("SELECT pg_advisory_lock(hashtextextended($1::text, 0))", [b.batchId]);
      const busy = await post(app, b);
      expect(busy.status).toBe(503);
      expect(busy.body).toEqual({ error: "busy" });
      expect(busy.headers["retry-after"]).toBe("5");
      await client.query("SELECT pg_advisory_unlock(hashtextextended($1::text, 0))", [b.batchId]);
      const ok = await post(app, b);
      expect(ok.status).toBe(200);
      expect(ok.headers["idempotent-replay"]).toBeUndefined();
    } finally {
      client.release();
      await holder.end();
      await pool.end();
    }
  });
});
