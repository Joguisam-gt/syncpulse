import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ManifestSchema } from "@syncpulse/shared";
import { devices, events, tickets } from "../src/schema.js";
import { SEED_EVENT_ID, seedDatabase, seedDeviceToken } from "../src/seed.js";
import { createTestContext, hasDb } from "./helpers/db.js";

const url = `/api/v1/events/${SEED_EVENT_ID}/manifest`;
const bearer = (id: string) => `Bearer ${seedDeviceToken(id)}`;

describe.skipIf(!hasDb)("auth de dispositivo + GET manifest", () => {
  const ctx = createTestContext();
  beforeEach(async () => {
    await ctx.reset();
    await seedDatabase(ctx.orm, { tickets: 5 });
  });
  afterAll(ctx.close);

  const get = (path = url) => request(ctx.app).get(path);

  describe("auth", () => {
    it("token válido → 200", async () => {
      expect((await get().set("Authorization", bearer("dev-a"))).status).toBe(200);
    });
    it("sin Authorization → 401", async () => {
      expect((await get()).status).toBe(401);
    });
    it("token inválido o esquema erróneo → 401", async () => {
      expect((await get().set("Authorization", "Bearer nope")).status).toBe(401);
      expect((await get().set("Authorization", seedDeviceToken("dev-a"))).status).toBe(401);
    });
    it("dispositivo revocado → 401", async () => {
      const res = await get().set("Authorization", bearer("dev-stolen"));
      expect(res.status).toBe(401);
      await ctx.orm.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, "dev-a"));
      expect((await get().set("Authorization", bearer("dev-a"))).status).toBe(401);
    });
  });

  describe("manifest", () => {
    it("primera descarga completa conforme al esquema", async () => {
      const res = await get().set("Authorization", bearer("dev-a"));
      const m = ManifestSchema.parse(res.body);
      expect(m.eventId).toBe(SEED_EVENT_ID);
      expect(m.cursor).toBe("0");
      expect(m.publicKey.length).toBeGreaterThan(0);
      expect(m.policy).toBe("single_entry");
      expect(m.gate).toEqual({ gateId: "gate-a", zone: "general", direction: "in" });
      expect(m.tickets).toHaveLength(5);
      expect(m.tickets.filter((t) => t.status === "revoked").map((t) => t.ticketId)).toEqual([
        "tkt-0005",
      ]);
      expect(Number(m.nextCursor)).toBeGreaterThan(0);
    });

    it("since devuelve solo cambios; sin cambios, vacío y mismo cursor", async () => {
      const first = ManifestSchema.parse((await get().set("Authorization", bearer("dev-a"))).body);
      const none = ManifestSchema.parse(
        (await get(`${url}?since=${first.nextCursor}`).set("Authorization", bearer("dev-a"))).body,
      );
      expect(none.tickets).toEqual([]);
      expect(none.nextCursor).toBe(first.nextCursor);

      await ctx.orm
        .update(tickets)
        .set({ revokedAt: new Date() })
        .where(eq(tickets.id, "tkt-0002"));
      const delta = ManifestSchema.parse(
        (await get(`${url}?since=${first.nextCursor}`).set("Authorization", bearer("dev-a"))).body,
      );
      expect(delta.tickets).toMatchObject([{ ticketId: "tkt-0002", status: "revoked" }]);
      expect(BigInt(delta.nextCursor)).toBeGreaterThan(BigInt(first.nextCursor));
    });

    it("otro evento → 403", async () => {
      await ctx.orm.insert(events).values({ id: "otro", name: "Otro", publicKey: "k" });
      const res = await get("/api/v1/events/otro/manifest").set("Authorization", bearer("dev-a"));
      expect(res.status).toBe(403);
    });

    it("query inválida → 400", async () => {
      for (const q of ["?since=abc", "?since=-1", "?since=1&x=2"]) {
        const res = await get(`${url}${q}`).set("Authorization", bearer("dev-a"));
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ error: "validation_error" });
      }
    });
  });
});
