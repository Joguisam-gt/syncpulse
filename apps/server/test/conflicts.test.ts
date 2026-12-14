import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ConflictListSchema, ConflictSchema } from "@syncpulse/shared";
import { TEST_ADMIN_KEY, hasDb } from "./helpers/db.js";
import { at, createScenarioKit } from "./helpers/scenario.js";

const kit = createScenarioKit();
const { ctx } = kit;
const admin = { Authorization: `Bearer ${TEST_ADMIN_KEY}` };
const EVENT = "evt-congreso-2026";

describe.skipIf(!hasDb)("rutas de conflictos (supervisor)", () => {
  let conflictId = "";
  let scanIds: string[] = [];

  beforeEach(async () => {
    kit.nowMs = at(10);
    kit.skew = {};
    await kit.setup();
    const a = kit.scan("dev-a", 3, at(8, 2, 10));
    const c = kit.scan("dev-c", 3, at(8, 2, 40));
    scanIds = [a.scanId, c.scanId];
    await kit.send("dev-a", [a]);
    await kit.send("dev-c", [c]);
    const res = await request(ctx.app).get(`/api/v1/events/${EVENT}/conflicts`).set(admin);
    conflictId = ConflictListSchema.parse(res.body).conflicts[0]?.id ?? "";
  });
  afterAll(ctx.close);

  describe("auth", () => {
    it("sin cabecera o clave errónea → 401", async () => {
      const url = `/api/v1/events/${EVENT}/conflicts`;
      expect((await request(ctx.app).get(url)).status).toBe(401);
      expect((await request(ctx.app).get(url).set("Authorization", "Bearer otra")).status).toBe(
        401,
      );
      const post = await request(ctx.app)
        .post(`/api/v1/conflicts/${conflictId}/resolve`)
        .send({ decision: "approve" });
      expect(post.status).toBe(401);
    });
    it("el token de un dispositivo no sirve como clave de supervisor", async () => {
      const res = await request(ctx.app)
        .get(`/api/v1/events/${EVENT}/conflicts`)
        .set("Authorization", "Bearer seed-token-dev-a");
      expect(res.status).toBe(401);
    });
    it("sin ADMIN_KEY configurada → 503 admin_disabled", async () => {
      const app = ctx.makeApp({ adminKey: undefined });
      const res = await request(app).get(`/api/v1/events/${EVENT}/conflicts`).set(admin);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: "admin_disabled" });
      expect(
        (await request(app).post(`/api/v1/conflicts/${conflictId}/resolve`).send({})).status,
      ).toBe(503);
    });
  });

  describe("GET /events/:id/conflicts", () => {
    it("lista los abiertos con sus escaneos, conforme a ConflictList", async () => {
      const res = await request(ctx.app).get(`/api/v1/events/${EVENT}/conflicts`).set(admin);
      expect(res.status).toBe(200);
      const body = ConflictListSchema.parse(res.body);
      expect(body.eventId).toBe(EVENT);
      expect(body.conflicts).toHaveLength(1);
      const [c] = body.conflicts;
      expect(c).toMatchObject({ kind: "duplicate_gate", status: "open", resolution: null });
      expect(c?.scans.map((s) => [s.scanId, s.gateId, s.deviceId, s.status])).toEqual([
        [scanIds[0], "gate-a", "dev-a", "ACCEPTED"],
        [scanIds[1], "gate-c", "dev-c", "FLAGGED"],
      ]);
    });
    it("status=resolved vacío, status=all incluye todo, status inválido → 400", async () => {
      const get = (q: string) =>
        request(ctx.app).get(`/api/v1/events/${EVENT}/conflicts${q}`).set(admin);
      expect(ConflictListSchema.parse((await get("?status=resolved")).body).conflicts).toEqual([]);
      expect(ConflictListSchema.parse((await get("?status=all")).body).conflicts).toHaveLength(1);
      expect((await get("?status=x")).status).toBe(400);
    });
    it("evento sin conflictos o desconocido → lista vacía", async () => {
      const res = await request(ctx.app).get("/api/v1/events/otro/conflicts").set(admin);
      expect(res.status).toBe(200);
      expect(ConflictListSchema.parse(res.body).conflicts).toEqual([]);
    });
  });

  describe("POST /conflicts/:id/resolve", () => {
    const resolve = (id: string, body: unknown = { decision: "deny" }) =>
      request(ctx.app)
        .post(`/api/v1/conflicts/${id}/resolve`)
        .set(admin)
        .send(body as object);

    it("resuelve, registra decisión y fecha, y deja de estar abierto", async () => {
      const res = await resolve(conflictId, { decision: "deny", note: "QR compartido" });
      expect(res.status).toBe(200);
      const c = ConflictSchema.parse(res.body);
      expect(c).toMatchObject({
        id: conflictId,
        status: "resolved",
        resolution: { decision: "deny", note: "QR compartido" },
        resolvedAt: new Date(kit.nowMs).toISOString(),
      });
      const open = await request(ctx.app).get(`/api/v1/events/${EVENT}/conflicts`).set(admin);
      expect(ConflictListSchema.parse(open.body).conflicts).toEqual([]);
      const all = await request(ctx.app)
        .get(`/api/v1/events/${EVENT}/conflicts?status=resolved`)
        .set(admin);
      expect(ConflictListSchema.parse(all.body).conflicts).toHaveLength(1);
    });
    it("segunda resolución → 409 already_resolved", async () => {
      expect((await resolve(conflictId)).status).toBe(200);
      const again = await resolve(conflictId, { decision: "approve" });
      expect(again.status).toBe(409);
      expect(again.body).toEqual({ error: "already_resolved" });
    });
    it("conflicto inexistente o id inválido → 404", async () => {
      expect((await resolve(randomUUID())).status).toBe(404);
      expect((await resolve("no-es-uuid")).status).toBe(404);
    });
    it("cuerpo inválido → 400", async () => {
      expect((await resolve(conflictId, { decision: "quizá" })).status).toBe(400);
      expect((await resolve(conflictId, {})).status).toBe(400);
    });
    it("resolver no cambia checkins y un conflicto resuelto no se recrea al recalcular", async () => {
      await resolve(conflictId);
      // Nuevo lote sobre el mismo boleto: se recalcula, pero el resuelto sigue siendo único.
      const later = kit.scan("dev-a", 3, at(9, 30));
      expect((await kit.send("dev-a", [later]))[0]?.status).toBe("DUPLICATE_LOST");
      const all = await request(ctx.app)
        .get(`/api/v1/events/${EVENT}/conflicts?status=all`)
        .set(admin);
      const list = ConflictListSchema.parse(all.body).conflicts;
      expect(list).toHaveLength(1);
      expect(list[0]?.status).toBe("resolved");
    });
  });
});
