import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  SyncResponseSchema,
  formatHlc,
  generateQrKeyPair,
  importQrPrivateKey,
  signQr,
  type ScanRecord,
  type SyncBatch,
  type SyncResponse,
} from "@syncpulse/shared";
import { hashToken } from "../src/auth.js";
import { MAX_SCAN_AGE_MS, MAX_SCAN_AHEAD_MS, correctHlc } from "../src/sync.js";
import { checkins, devices, gates, scans, tickets } from "../src/schema.js";
import {
  SEED_EVENT_ID,
  seedDatabase,
  seedDeviceToken,
  seedTicketId,
  type SeedResult,
} from "../src/seed.js";
import { createTestContext, hasDb } from "./helpers/db.js";
import { uuidv7 } from "./helpers/uuid.js";

const bearer = (id: string) => `Bearer ${seedDeviceToken(id)}`;
const GATE_OF: Record<string, string> = { "dev-a": "gate-a", "dev-b": "gate-b", "dev-c": "gate-c" };
let clock = 1_765_000_000_000;
let counter = 0;

describe.skipIf(!hasDb)("POST /api/v1/sync/scans", () => {
  const ctx = createTestContext({ now: () => new Date(clock) });
  let seed: SeedResult;
  let privateKey: CryptoKey;

  beforeEach(async () => {
    await ctx.reset();
    seed = await seedDatabase(ctx.orm, { tickets: 20 });
    privateKey = await importQrPrivateKey(seed.generatedPrivateKey ?? "");
  });
  afterAll(ctx.close);

  const qrOf = (n: number): string => seed.qrs[n - 1]?.qr ?? "";

  function scan(deviceId: string, n: number, over: Partial<ScanRecord> = {}): ScanRecord {
    clock += 1;
    return {
      scanId: uuidv7(clock),
      deviceId,
      gateId: GATE_OF[deviceId] ?? "gate-a",
      ticketId: seedTicketId(n),
      qr: qrOf(n),
      scannedAt: new Date(clock).toISOString(),
      hlc: formatHlc({ wallMs: clock, counter: counter++ % 999_999, nodeId: deviceId }),
      ...over,
    };
  }
  function batchOf(deviceId: string, list: ScanRecord[], over: Partial<SyncBatch> = {}): SyncBatch {
    return {
      batchId: randomUUID(),
      deviceId,
      deviceTime: new Date(clock).toISOString(),
      hlc: formatHlc({ wallMs: clock, counter: 0, nodeId: deviceId }),
      scans: list,
      ...over,
    };
  }
  const post = (b: SyncBatch, token = "dev-a", key: string | null = b.batchId) => {
    const r = request(ctx.app).post("/api/v1/sync/scans").set("Authorization", bearer(token));
    if (key !== null) void r.set("Idempotency-Key", key);
    return r.send(b);
  };
  const totals = async () => ({
    checkins: (await ctx.orm.select({ n: count() }).from(checkins))[0]?.n,
    scans: (await ctx.orm.select({ n: count() }).from(scans))[0]?.n,
  });

  describe("auth y cabeceras", () => {
    it("sin token → 401", async () => {
      const b = batchOf("dev-a", [scan("dev-a", 1)]);
      const res = await request(ctx.app).post("/api/v1/sync/scans").send(b);
      expect(res.status).toBe(401);
    });
    it("deviceId del lote ajeno → 403", async () => {
      const b = batchOf("dev-b", [scan("dev-b", 1)]);
      expect((await post(b, "dev-a")).status).toBe(403);
    });
    it("cuerpo inválido → 400", async () => {
      const b = batchOf("dev-a", []);
      expect((await post(b)).status).toBe(400);
    });
    it("sin Idempotency-Key o distinta de batchId → 400", async () => {
      const b = batchOf("dev-a", [scan("dev-a", 1)]);
      expect((await post(b, "dev-a", null)).status).toBe(400);
      const bad = await post(b, "dev-a", randomUUID());
      expect(bad.status).toBe(400);
      expect(bad.body).toEqual({ error: "idempotency_key_mismatch" });
      expect((await totals()).scans).toBe(0);
    });
  });

  describe("resultados por escaneo", () => {
    it("ACCEPTED y respuesta conforme a SyncResponse", async () => {
      const b = batchOf("dev-a", [scan("dev-a", 1), scan("dev-a", 2)]);
      const res = await post(b);
      expect(res.status).toBe(200);
      expect(res.headers["idempotent-replay"]).toBeUndefined();
      const body: SyncResponse = SyncResponseSchema.parse(res.body);
      expect(body.results.map((r) => r.status)).toEqual(["ACCEPTED", "ACCEPTED"]);
      expect(await totals()).toEqual({ checkins: 2, scans: 2 });
    });

    it("REJECTED con cada motivo", async () => {
      const other = await generateQrKeyPair();
      const forged = await signQr(
        { ticketId: seedTicketId(3), eventId: SEED_EVENT_ID, zona: "general" },
        other.privateKey,
      );
      const foreignEvent = await signQr(
        { ticketId: seedTicketId(3), eventId: "otro", zona: "general" },
        privateKey,
      );
      const list = [
        scan("dev-a", 1, { qr: "basura" }),
        scan("dev-a", 2, { qr: forged }),
        scan("dev-a", 3, { qr: foreignEvent }),
        scan("dev-a", 4, { qr: qrOf(5) }), // ticketId no coincide con el payload
        scan("dev-a", 6, { gateId: "gate-b" }), // puerta distinta de la del dispositivo
        scan("dev-a", 7, { gateId: "no-existe" }),
        scan("dev-a", 8, {
          ticketId: "tkt-9999",
          qr: await signQr(
            { ticketId: "tkt-9999", eventId: SEED_EVENT_ID, zona: "general" },
            privateKey,
          ),
        }),
        scan("dev-c", 6, { deviceId: "dev-a", gateId: "gate-a" }), // válido (control)
      ];
      // wrong_zone: boleto vip en puerta general
      list.push(scan("dev-a", 5));
      // revoked: boleto general revocado (el 20 del seed es vip y caería en wrong_zone)
      await ctx.orm
        .update(tickets)
        .set({ revokedAt: new Date(clock) })
        .where(eq(tickets.id, seedTicketId(19)));
      list.push(scan("dev-a", 19));
      const res = await post(batchOf("dev-a", list));
      expect(res.status).toBe(200);
      const body = SyncResponseSchema.parse(res.body);
      expect(body.results.map((r) => [r.status, r.reason])).toEqual([
        ["REJECTED", "bad_qr:malformed"],
        ["REJECTED", "bad_qr:bad_signature"],
        ["REJECTED", "bad_qr:wrong_event"],
        ["REJECTED", "bad_qr:ticket_mismatch"],
        ["REJECTED", "wrong_gate"],
        ["REJECTED", "wrong_gate"],
        ["REJECTED", "unknown_ticket"],
        ["ACCEPTED", undefined],
        ["REJECTED", "wrong_zone"],
        ["FLAGGED", "revoked_late"],
      ]);
      expect((await totals()).checkins).toBe(1);
    });

    it("REPLAY: scanId ya procesado, en otro lote y dentro del mismo lote", async () => {
      const s = scan("dev-a", 1);
      await post(batchOf("dev-a", [s]));
      const dup = scan("dev-a", 2);
      const res = await post(batchOf("dev-a", [s, dup, dup]));
      const body = SyncResponseSchema.parse(res.body);
      expect(body.results).toEqual([
        { scanId: s.scanId, status: "REPLAY", reason: "ACCEPTED" },
        { scanId: dup.scanId, status: "ACCEPTED" },
        { scanId: dup.scanId, status: "REPLAY", reason: "ACCEPTED" },
      ]);
      expect(await totals()).toEqual({ checkins: 2, scans: 2 });
    });

    it("DUPLICATE_LOST entre dos puertas", async () => {
      const a = scan("dev-a", 1);
      // 10 min después: fuera de la ventana de `duplicate_gate` (si no, sería FLAGGED).
      clock += 600_000;
      const b = scan("dev-b", 1);
      const r1 = await post(batchOf("dev-a", [a]), "dev-a");
      const r2 = await post(batchOf("dev-b", [b]), "dev-b");
      expect(SyncResponseSchema.parse(r1.body).results[0]?.status).toBe("ACCEPTED");
      expect(SyncResponseSchema.parse(r2.body).results[0]?.status).toBe("DUPLICATE_LOST");
      expect((await totals()).checkins).toBe(1);
      const [row] = await ctx.orm.select().from(scans).where(eq(scans.scanId, b.scanId));
      expect(row?.status).toBe("DUPLICATE_LOST");
    });
  });

  describe("desfase de reloj", () => {
    it("guarda el desfase en el dispositivo y en el escaneo", async () => {
      const s = scan("dev-a", 1);
      const b = batchOf("dev-a", [s], { deviceTime: new Date(clock - 5 * 60_000).toISOString() });
      expect((await post(b)).status).toBe(200);
      const [dev] = await ctx.orm.select().from(devices).where(eq(devices.id, "dev-a"));
      expect(dev?.clockOffsetMs).toBe(5 * 60_000);
      expect(dev?.clockSyncedAt).not.toBeNull();
      const [row] = await ctx.orm.select().from(scans).where(eq(scans.scanId, s.scanId));
      expect(row?.clockOffsetMs).toBe(5 * 60_000);
      const wall = Number(s.hlc.slice(0, 13)) + 5 * 60_000;
      expect(row?.correctedHlc).toBe(`${String(wall)}${s.hlc.slice(13)}`);
    });
    it("|desfase| > 24 h → 400 y no se aplica nada", async () => {
      const b = batchOf("dev-a", [scan("dev-a", 1)], {
        deviceTime: new Date(clock - 25 * 3_600_000).toISOString(),
      });
      const res = await post(b);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: "clock_skew_too_large" });
      expect(await totals()).toEqual({ checkins: 0, scans: 0 });
    });
  });

  describe("tiempo del escaneo acotado (bad_time)", () => {
    const hlcAt = (wallMs: number, nodeId = "dev-a") => formatHlc({ wallMs, counter: 0, nodeId });
    const DAY = 24 * 3_600_000;

    it("HLC con wallMs 0 → REJECTED bad_time y el resto del lote se procesa", async () => {
      const bad = scan("dev-a", 1, { hlc: hlcAt(0) });
      const ok = scan("dev-a", 2);
      const res = await post(batchOf("dev-a", [bad, ok]));
      expect(res.status).toBe(200);
      expect(SyncResponseSchema.parse(res.body).results).toEqual([
        { scanId: bad.scanId, status: "REJECTED", reason: "bad_time" },
        { scanId: ok.scanId, status: "ACCEPTED" },
      ]);
      const [row] = await ctx.orm.select().from(scans).where(eq(scans.scanId, bad.scanId));
      expect(row).toMatchObject({ status: "REJECTED", reason: "bad_time" });
      expect(await totals()).toEqual({ checkins: 1, scans: 2 });
    });

    it("HLC con wallMs enorme y desfase positivo → 200 (no 500), REJECTED bad_time", async () => {
      const huge = scan("dev-a", 1, { hlc: hlcAt(9_999_999_999_999) });
      const ok = scan("dev-a", 2);
      // Reloj del dispositivo 1 s atrasado: offset +1000 haría desbordar el HLC corregido.
      const b = batchOf("dev-a", [huge, ok], { deviceTime: new Date(clock - 1000).toISOString() });
      const res = await post(b);
      expect(res.status).toBe(200);
      expect(SyncResponseSchema.parse(res.body).results.map((r) => [r.status, r.reason])).toEqual([
        ["REJECTED", "bad_time"],
        ["ACCEPTED", undefined],
      ]);
      const [row] = await ctx.orm.select().from(scans).where(eq(scans.scanId, huge.scanId));
      expect(row?.correctedHlc.slice(0, 13)).toBe("9999999999999");
    });

    it("scannedAt fuera de [deviceTime − 7 d, deviceTime + 5 min] → bad_time", async () => {
      const deviceMs = clock + 10;
      const list = [
        scan("dev-a", 1, { scannedAt: new Date(deviceMs - MAX_SCAN_AGE_MS - 1).toISOString() }),
        scan("dev-a", 2, { scannedAt: new Date(deviceMs + MAX_SCAN_AHEAD_MS + 1).toISOString() }),
        scan("dev-a", 3, {
          scannedAt: new Date(deviceMs - 6 * DAY).toISOString(),
          hlc: hlcAt(deviceMs - 6 * DAY),
        }),
        scan("dev-a", 4, {
          scannedAt: new Date(deviceMs + MAX_SCAN_AHEAD_MS).toISOString(),
          hlc: hlcAt(deviceMs + MAX_SCAN_AHEAD_MS),
        }),
        scan("dev-a", 5, { hlc: hlcAt(deviceMs + MAX_SCAN_AHEAD_MS + 1) }),
      ];
      const res = await post(
        batchOf("dev-a", list, { deviceTime: new Date(deviceMs).toISOString() }),
      );
      expect(res.status).toBe(200);
      expect(SyncResponseSchema.parse(res.body).results.map((r) => r.reason ?? r.status)).toEqual([
        "bad_time",
        "bad_time",
        "ACCEPTED",
        "ACCEPTED",
        "bad_time",
      ]);
    });

    it("correctHlc nunca sale de [0, 9999999999999]", () => {
      expect(correctHlc(hlcAt(9_999_999_999_000), 5_000).slice(0, 13)).toBe("9999999999999");
      expect(correctHlc(hlcAt(1_000), -5_000).slice(0, 13)).toBe("0000000000000");
      expect(correctHlc(hlcAt(1_000), 500).slice(0, 13)).toBe("0000000001500");
    });
  });

  describe("idempotencia por lote", () => {
    it("misma clave con otro cuerpo → 422 y sin cambios", async () => {
      const b = batchOf("dev-a", [scan("dev-a", 1)]);
      await post(b);
      const changed = { ...b, scans: [scan("dev-a", 2)] };
      const res = await post(changed);
      expect(res.status).toBe(422);
      expect(res.body).toEqual({ error: "idempotency_key_reused" });
      expect(await totals()).toEqual({ checkins: 1, scans: 1 });
    });

    it("clave de otro dispositivo → 403", async () => {
      const b = batchOf("dev-a", [scan("dev-a", 1)]);
      await post(b);
      const mine = { ...batchOf("dev-b", [scan("dev-b", 2)]), batchId: b.batchId };
      expect((await post(mine, "dev-b")).status).toBe(403);
    });

    it("envío concurrente del mismo lote → una sola aplicación", async () => {
      const b = batchOf("dev-a", [scan("dev-a", 1), scan("dev-a", 2), scan("dev-a", 3)]);
      const rs = await Promise.all(Array.from({ length: 5 }, () => post(b)));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      expect(rs.filter((r) => r.headers["idempotent-replay"] === "true")).toHaveLength(4);
      for (const r of rs) expect(r.body).toEqual(rs[0]?.body);
      expect(await totals()).toEqual({ checkins: 3, scans: 3 });
    });
  });

  // Escenario 3 del plan: la respuesta se pierde y la puerta reintenta.
  it("escenario 3: mismo lote 3 veces → respuestas idénticas, sin duplicar", async () => {
    const b = batchOf("dev-a", [scan("dev-a", 1), scan("dev-a", 2), scan("dev-a", 3)]);
    const first = await post(b);
    const after = await totals();
    const second = await post(b);
    const third = await post(b);
    expect(first.headers["idempotent-replay"]).toBeUndefined();
    expect(second.headers["idempotent-replay"]).toBe("true");
    expect(third.headers["idempotent-replay"]).toBe("true");
    expect(second.body).toEqual(first.body);
    expect(third.body).toEqual(first.body);
    expect(after).toEqual({ checkins: 3, scans: 3 });
    expect(await totals()).toEqual(after);
  });

  // Escenario 1 del plan: congreso con 2 000 asistentes y 4 puertas.
  it("escenario 1: 2 000 asistentes, 4 puertas, lotes de 200 → 0 duplicados, 0 pérdidas", async () => {
    await ctx.reset();
    const big = await seedDatabase(ctx.orm, { tickets: 2000, vipEvery: 0, revokeLast: false });
    // Todas las puertas en zona general: gate-c sin zona y una cuarta puerta.
    await ctx.orm.update(gates).set({ zone: null }).where(eq(gates.id, "gate-c"));
    await ctx.orm
      .insert(gates)
      .values({ id: "gate-d", eventId: SEED_EVENT_ID, name: "Puerta D", zone: "general" });
    await ctx.orm.insert(devices).values({
      id: "dev-d",
      eventId: SEED_EVENT_ID,
      gateId: "gate-d",
      name: "Tablet D",
      tokenHash: hashToken(seedDeviceToken("dev-d")),
    });
    const devs = ["dev-a", "dev-b", "dev-c", "dev-d"];
    const gateOf = (d: string) => (d === "dev-d" ? "gate-d" : (GATE_OF[d] ?? "gate-a"));
    const mk = (d: string, n: number): ScanRecord => ({
      ...scan(d, 1),
      gateId: gateOf(d),
      ticketId: seedTicketId(n),
      qr: big.qrs[n - 1]?.qr ?? "",
    });

    // Cada puerta escanea 500 asistentes distintos, en lotes de 200 (200+200+100).
    const accepted = new Set<string>();
    const sends: Promise<void>[] = [];
    for (const [i, d] of devs.entries()) {
      const mine = Array.from({ length: 500 }, (_, k) => mk(d, i * 500 + k + 1));
      sends.push(
        (async () => {
          for (let off = 0; off < mine.length; off += 200) {
            const res = await post(batchOf(d, mine.slice(off, off + 200)), d);
            expect(res.status).toBe(200);
            for (const r of SyncResponseSchema.parse(res.body).results) {
              expect(r.status).toBe("ACCEPTED");
              accepted.add(r.scanId);
            }
          }
        })(),
      );
    }
    await Promise.all(sends);
    expect(accepted.size).toBe(2000);
    expect((await ctx.orm.select({ n: count() }).from(checkins))[0]?.n).toBe(2000);
    expect((await ctx.orm.select({ n: count() }).from(tickets))[0]?.n).toBe(2000);

    // Reescaneos en otra puerta: DUPLICATE_LOST, sin checkins nuevos.
    // 10 min después (fuera de la ventana de `duplicate_gate`).
    clock += 600_000;
    const rescans = [1, 501, 1001, 1501].map((n, i) => mk(devs[(i + 1) % 4] ?? "dev-a", n));
    for (const r of rescans) {
      const res = await post(batchOf(r.deviceId, [r]), r.deviceId);
      expect(SyncResponseSchema.parse(res.body).results[0]?.status).toBe("DUPLICATE_LOST");
    }
    expect((await ctx.orm.select({ n: count() }).from(checkins))[0]?.n).toBe(2000);
    expect((await ctx.orm.select({ n: count() }).from(scans))[0]?.n).toBe(2004);
  }, 30_000);
});
