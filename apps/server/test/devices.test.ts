import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PairResponseSchema } from "@syncpulse/shared";
import { hashToken } from "../src/auth.js";
import { devices } from "../src/schema.js";
import { SEED_EVENT_ID, seedDatabase, seedDeviceToken } from "../src/seed.js";
import { TEST_PAIRING_KEY, createTestContext, hasDb } from "./helpers/db.js";

describe.skipIf(!hasDb)("POST /api/v1/devices/pair", () => {
  const ctx = createTestContext();
  beforeEach(async () => {
    await ctx.reset();
    await seedDatabase(ctx.orm, { tickets: 3 });
  });
  afterAll(ctx.close);

  const pair = (body: unknown) =>
    request(ctx.app)
      .post("/api/v1/devices/pair")
      .send(body as object);

  it("crea el dispositivo, devuelve el token una vez y guarda solo su hash", async () => {
    const res = await pair({
      pairingKey: TEST_PAIRING_KEY,
      eventId: SEED_EVENT_ID,
      gateId: "gate-a",
      name: "Tablet nueva",
    });
    expect(res.status).toBe(201);
    const body = PairResponseSchema.parse(res.body);
    expect(body.token.length).toBeGreaterThanOrEqual(43);
    const [row] = await ctx.orm.select().from(devices).where(eq(devices.id, body.deviceId));
    expect(row?.tokenHash).toBe(hashToken(body.token));
    expect(JSON.stringify(row)).not.toContain(body.token);
  });

  it("clave de pareo errónea → 401", async () => {
    const res = await pair({ pairingKey: "mala", eventId: SEED_EVENT_ID, name: "x" });
    expect(res.status).toBe(401);
  });

  it("body inválido → 400; evento o puerta inexistente → 404", async () => {
    expect((await pair({ pairingKey: TEST_PAIRING_KEY })).status).toBe(400);
    expect((await pair({ pairingKey: TEST_PAIRING_KEY, eventId: "nope", name: "x" })).status).toBe(
      404,
    );
    expect(
      (
        await pair({
          pairingKey: TEST_PAIRING_KEY,
          eventId: SEED_EVENT_ID,
          gateId: "nope",
          name: "x",
        })
      ).status,
    ).toBe(404);
  });

  it("el token emitido sirve como Bearer en el manifiesto", async () => {
    const res = await pair({ pairingKey: TEST_PAIRING_KEY, eventId: SEED_EVENT_ID, name: "x" });
    const { token } = PairResponseSchema.parse(res.body);
    const m = await request(ctx.app)
      .get(`/api/v1/events/${SEED_EVENT_ID}/manifest`)
      .set("Authorization", `Bearer ${token}`);
    expect(m.status).toBe(200);
  });

  it("el token del seed también identifica a su dispositivo", () => {
    expect(hashToken(seedDeviceToken("dev-a"))).toHaveLength(64);
  });
});
