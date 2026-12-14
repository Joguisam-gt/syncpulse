import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, createPool } from "../src/db.js";
import { runMigrations } from "../src/migrate.js";
import { devices, events, gates, scans, tickets } from "../src/schema.js";

const databaseUrl = process.env["DATABASE_URL"];

describe.skipIf(!databaseUrl)("esquema y migraciones (BD real)", () => {
  const pool = createPool(databaseUrl ?? "");
  const db = createDb(pool);
  const suffix = Date.now().toString(36);
  const eventId = `ev-${suffix}`;

  beforeAll(async () => {
    await runMigrations(db, fileURLToPath(new URL("../drizzle", import.meta.url)));
    await db.insert(events).values({ id: eventId, name: "Test", publicKey: "pk" });
    await db.insert(gates).values({ id: `g-${suffix}`, eventId, name: "A" });
    await db.insert(devices).values({
      id: `d-${suffix}`,
      eventId,
      gateId: `g-${suffix}`,
      name: "tablet",
      tokenHash: `hash-${suffix}`,
    });
  });
  afterAll(async () => {
    await db.delete(scans).where(sql`event_id = ${eventId}`);
    await db.delete(events).where(sql`id = ${eventId}`);
    await pool.end();
  });

  it("crea todas las tablas", async () => {
    const res = await pool.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const names = res.rows.map((r) => r.table_name);
    for (const t of [
      "events",
      "gates",
      "devices",
      "tickets",
      "scans",
      "checkins",
      "conflicts",
      "idempotency_keys",
    ]) {
      expect(names).toContain(t);
    }
  });

  it("la PK de scans rechaza un scan_id duplicado", async () => {
    const row = {
      scanId: "0190a000-0000-7000-8000-000000000001",
      eventId,
      deviceId: `d-${suffix}`,
      gateId: `g-${suffix}`,
      ticketId: "t-1",
      scannedAt: new Date(),
      hlc: "0000000000001-000000-a",
      correctedHlc: "0000000000001-000000-a",
      status: "ACCEPTED" as const,
    };
    await db.insert(scans).values(row);
    await expect(db.insert(scans).values(row)).rejects.toThrow();
  });

  it("updated_seq de tickets crece en cada insert/update", async () => {
    const id = `t-${suffix}`;
    await db.insert(tickets).values({ id, eventId, zona: "VIP" });
    const first = (
      await db
        .select()
        .from(tickets)
        .where(sql`id = ${id}`)
    )[0];
    await db
      .update(tickets)
      .set({ revokedAt: new Date() })
      .where(sql`id = ${id}`);
    const second = (
      await db
        .select()
        .from(tickets)
        .where(sql`id = ${id}`)
    )[0];
    expect(second?.updatedSeq).toBeGreaterThan(first?.updatedSeq ?? 0n);
  });
});
