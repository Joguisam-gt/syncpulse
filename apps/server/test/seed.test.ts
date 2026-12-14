import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { importQrPublicKey, verifyQr } from "@syncpulse/shared";
import { devices, events, gates, tickets } from "../src/schema.js";
import { SEED_EVENT_ID, seedDatabase } from "../src/seed.js";
import { createTestContext, hasDb } from "./helpers/db.js";

describe.skipIf(!hasDb)("seed", () => {
  const ctx = createTestContext();
  beforeEach(ctx.reset);
  afterAll(ctx.close);

  it("es idempotente y no mueve los cursores al repetirse", async () => {
    const first = await seedDatabase(ctx.orm, { tickets: 10 });
    const before = await ctx.orm.select().from(tickets);
    await seedDatabase(ctx.orm, { tickets: 10 });
    const after = await ctx.orm.select().from(tickets);
    expect(after.map((t) => t.updatedSeq)).toEqual(before.map((t) => t.updatedSeq));
    expect(await ctx.orm.select().from(events)).toHaveLength(1);
    expect(await ctx.orm.select().from(gates)).toHaveLength(3);
    expect(await ctx.orm.select().from(devices)).toHaveLength(4);
    expect(first.qrs).toHaveLength(10);
  });

  it("los QR verifican con la clave pública del evento; el último boleto queda revocado", async () => {
    const res = await seedDatabase(ctx.orm, { tickets: 5 });
    const [ev] = await ctx.orm.select().from(events).where(eq(events.id, SEED_EVENT_ID));
    const key = await importQrPublicKey(ev?.publicKey ?? "");
    for (const t of res.qrs) {
      const v = await verifyQr(t.qr, key, { expectedEventId: SEED_EVENT_ID });
      expect(v).toMatchObject({ ok: true, payload: { ticketId: t.ticketId, zona: t.zona } });
    }
    const [last] = await ctx.orm.select().from(tickets).where(eq(tickets.id, "tkt-0005"));
    expect(last?.revokedAt).not.toBeNull();
  });

  it("rechaza una sola mitad del par de claves", async () => {
    await expect(seedDatabase(ctx.orm, { privateKey: "x" })).rejects.toThrow(/juntas/);
  });
});
