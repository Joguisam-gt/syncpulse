import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { EventStatsSchema, type EventStats } from "@syncpulse/shared";
import { gates, tickets } from "../src/schema.js";
import { SEED_EVENT_ID, seedTicketId } from "../src/seed.js";
import { TEST_ADMIN_KEY, hasDb } from "./helpers/db.js";
import { at, createScenarioKit } from "./helpers/scenario.js";

const kit = createScenarioKit();
const { ctx } = kit;
const admin = { Authorization: `Bearer ${TEST_ADMIN_KEY}` };
const url = `/api/v1/events/${SEED_EVENT_ID}/stats`;

async function getStats(): Promise<EventStats> {
  const res = await request(ctx.app).get(url).set(admin);
  expect(res.status).toBe(200);
  return EventStatsSchema.parse(res.body);
}

describe.skipIf(!hasDb)("GET /events/:id/stats", () => {
  beforeEach(() => {
    kit.nowMs = at(10);
    kit.skew = {};
  });
  afterAll(ctx.close);

  it("exige ADMIN_KEY: 401 sin clave o con token de dispositivo, 503 sin configurar", async () => {
    await kit.setup();
    expect((await request(ctx.app).get(url)).status).toBe(401);
    expect(
      (await request(ctx.app).get(url).set("Authorization", "Bearer seed-token-dev-a")).status,
    ).toBe(401);
    expect(
      (
        await request(ctx.makeApp({ adminKey: undefined }))
          .get(url)
          .set(admin)
      ).status,
    ).toBe(503);
  });

  it("evento desconocido → 404 event_not_found", async () => {
    await kit.setup();
    const res = await request(ctx.app).get("/api/v1/events/no-existe/stats").set(admin);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "event_not_found" });
  });

  it("evento sin actividad: todo en cero y pendientes = boletos no revocados", async () => {
    await kit.setup({ tickets: 6, revokeLast: true });
    const s = await getStats();
    expect(s.tickets).toEqual({ total: 6, valid: 5, revoked: 1, admitted: 0, pending: 5 });
    expect(s.scans.total).toBe(0);
    expect(s.checkins).toBe(0);
    expect(s.capacity).toEqual({ event: null, inside: null });
    expect(s.gates.map((g) => g.gateId)).toEqual(["gate-a", "gate-b", "gate-c"]);
    expect(s.gates.every((g) => g.perMinute.length === 0)).toBe(true);
    expect(s.devices.map((d) => [d.deviceId, d.revoked, d.lastSyncAt])).toEqual([
      ["dev-a", false, null],
      ["dev-b", false, null],
      ["dev-c", false, null],
      ["dev-stolen", true, null],
    ]);
  });

  it("cuenta ingresos por puerta y minuto (hora corregida), estados y conflictos", async () => {
    await kit.setup({ tickets: 10, revokeLast: false });
    await ctx.orm
      .update(tickets)
      .set({ revokedAt: new Date(at(8, 1)) })
      .where(eq(tickets.id, seedTicketId(10)));
    kit.skew["dev-b"] = 5 * 60_000; // el reloj de B va 5 min atrasado
    // A: 3 ingresos en 8:00 y 1 en 8:01. B: 1 ingreso (8:07 real = 8:02 local).
    await kit.send("dev-a", [
      kit.scan("dev-a", 1, at(8, 0, 5)),
      kit.scan("dev-a", 2, at(8, 0, 20)),
      kit.scan("dev-a", 3, at(8, 0, 50)),
      kit.scan("dev-a", 4, at(8, 1, 10)),
    ]);
    await kit.send("dev-b", [
      kit.scan("dev-b", 5, at(8, 7)),
      kit.scan("dev-b", 1, at(8, 9)), // ya entró por A → DUPLICATE_LOST
    ]);
    await kit.send("dev-c", [kit.scan("dev-c", 10, at(8, 12))]); // revocado tarde → FLAGGED

    const s = await getStats();
    expect(s.tickets).toEqual({ total: 10, valid: 9, revoked: 1, admitted: 5, pending: 4 });
    expect(s.scans.total).toBe(7);
    expect(s.scans.byStatus).toEqual({
      ACCEPTED: 5,
      REPLAY: 0,
      DUPLICATE_LOST: 1,
      REJECTED: 0,
      FLAGGED: 1,
    });
    expect(s.checkins).toBe(5);
    expect(s.conflicts.open).toBe(1);
    expect(s.conflicts.byKind.revoked_late).toBe(1);

    const gate = (id: string) => s.gates.find((g) => g.gateId === id);
    expect(gate("gate-a")).toMatchObject({ accepted: 4, flagged: 0, duplicateLost: 0 });
    expect(gate("gate-a")?.perMinute).toEqual([
      { minute: new Date(at(8, 0)).toISOString(), count: 3 },
      { minute: new Date(at(8, 1)).toISOString(), count: 1 },
    ]);
    expect(gate("gate-b")).toMatchObject({ accepted: 1, duplicateLost: 1 });
    expect(gate("gate-b")?.perMinute).toEqual([
      { minute: new Date(at(8, 7)).toISOString(), count: 1 },
    ]);
    expect(gate("gate-c")).toMatchObject({ flagged: 1 });
    const devB = s.devices.find((d) => d.deviceId === "dev-b");
    expect(devB?.clockOffsetMs).toBe(5 * 60_000);
    expect(devB?.lastSyncAt).toBe(new Date(kit.nowMs).toISOString());
  });

  it("entry_exit: `inside` = entradas − salidas; con aforo muestra el límite del evento", async () => {
    await kit.setup({ policy: "entry_exit", eventCapacity: 50 });
    await ctx.orm.update(gates).set({ direction: "out" }).where(eq(gates.id, "gate-b"));
    await kit.send("dev-a", [kit.scan("dev-a", 1, at(8)), kit.scan("dev-a", 2, at(8, 1))]);
    await kit.send("dev-b", [kit.scan("dev-b", 1, at(9))]);
    const s = await getStats();
    expect(s.capacity).toEqual({ event: 50, inside: 1 });
    expect(s.gates.find((g) => g.gateId === "gate-b")?.direction).toBe("out");
    expect(s.tickets.admitted).toBe(2);
  });
});
