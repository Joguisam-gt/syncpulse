import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { SEED_EVENT_ID, seedDatabase } from "../src/seed.js";
import { TEST_ADMIN_KEY, TEST_PAIRING_KEY, createTestContext, hasDb } from "./helpers/db.js";

const AUTH = { windowMs: 60_000, limit: 3 };

describe.skipIf(!hasDb)("límite de intentos fallidos (pareo y supervisor)", () => {
  const ctx = createTestContext();
  beforeEach(async () => {
    await ctx.reset();
    await seedDatabase(ctx.orm, { tickets: 3 });
  });
  afterAll(ctx.close);

  const pair = (app: ReturnType<typeof ctx.makeApp>, pairingKey: string) =>
    request(app)
      .post("/api/v1/devices/pair")
      .send({ pairingKey, eventId: SEED_EVENT_ID, name: "Tablet" });

  it("pareo: tras el límite de claves erróneas responde 429 (también con la clave buena)", async () => {
    const app = ctx.makeApp({ rateLimits: { auth: AUTH } });
    for (let i = 0; i < AUTH.limit; i++) expect((await pair(app, "mala")).status).toBe(401);
    const blocked = await pair(app, "mala");
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "too_many_attempts" });
    expect(blocked.headers["ratelimit-policy"]).toBeDefined();
    expect((await pair(app, TEST_PAIRING_KEY)).status).toBe(429);
  });

  it("pareo: los intentos correctos y los 400 no cuentan", async () => {
    const app = ctx.makeApp({ rateLimits: { auth: AUTH } });
    for (let i = 0; i < AUTH.limit + 2; i++) {
      expect((await pair(app, TEST_PAIRING_KEY)).status).toBe(201);
      expect((await request(app).post("/api/v1/devices/pair").send({})).status).toBe(400);
    }
    expect((await pair(app, "mala")).status).toBe(401);
  });

  it("supervisor: conflictos y estadísticas comparten el límite por IP", async () => {
    const app = ctx.makeApp({ rateLimits: { auth: AUTH } });
    const get = (path: string, key: string) =>
      request(app)
        .get(`/api/v1/events/${SEED_EVENT_ID}/${path}`)
        .set("Authorization", `Bearer ${key}`);
    expect((await get("conflicts", TEST_ADMIN_KEY)).status).toBe(200);
    expect((await get("conflicts", "mala")).status).toBe(401);
    expect((await get("stats", "mala")).status).toBe(401);
    expect((await get("stats", "mala")).status).toBe(401);
    const blocked = await get("stats", TEST_ADMIN_KEY);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: "too_many_attempts" });
  });

  it("la IP del cliente sale de X-Forwarded-For solo con trust proxy", async () => {
    const fromIp = (app: ReturnType<typeof ctx.makeApp>, ip: string) =>
      request(app)
        .post("/api/v1/devices/pair")
        .set("X-Forwarded-For", ip)
        .send({ pairingKey: "mala", eventId: SEED_EVENT_ID, name: "Tablet" });

    // Con trust proxy, cada IP reenviada tiene su propio contador.
    const proxied = ctx.makeApp({ rateLimits: { auth: AUTH }, trustProxy: 1 });
    for (let i = 0; i < AUTH.limit; i++) await fromIp(proxied, "203.0.113.1");
    expect((await fromIp(proxied, "203.0.113.1")).status).toBe(429);
    expect((await fromIp(proxied, "203.0.113.2")).status).toBe(401);

    // Sin trust proxy (por defecto), la cabecera se ignora: cambiarla no evita el límite.
    const direct = ctx.makeApp({ rateLimits: { auth: AUTH } });
    for (let i = 0; i < AUTH.limit; i++) await fromIp(direct, `198.51.100.${String(i)}`);
    expect((await fromIp(direct, "198.51.100.99")).status).toBe(429);
  });
});
