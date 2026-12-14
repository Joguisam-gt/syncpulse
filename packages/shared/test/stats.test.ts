import { describe, expect, it } from "vitest";
import { EventStatsSchema, type EventStats } from "../src/index.js";

const stats = (): EventStats => ({
  eventId: "evt-1",
  policy: "single_entry",
  generatedAt: "2026-05-01T08:30:00.000Z",
  tickets: { total: 10, valid: 9, revoked: 1, admitted: 4, pending: 5 },
  scans: {
    total: 5,
    byStatus: { ACCEPTED: 4, REPLAY: 0, DUPLICATE_LOST: 1, REJECTED: 0, FLAGGED: 0 },
  },
  checkins: 4,
  conflicts: {
    open: 0,
    resolved: 0,
    byKind: { duplicate_gate: 0, revoked_late: 0, out_of_order: 0, over_capacity: 0 },
  },
  capacity: { event: null, inside: null },
  gates: [
    {
      gateId: "gate-1",
      name: "Puerta 1",
      direction: null,
      accepted: 4,
      flagged: 0,
      duplicateLost: 1,
      rejected: 0,
      perMinute: [{ minute: "2026-05-01T08:02:00.000Z", count: 4 }],
    },
  ],
  devices: [
    {
      deviceId: "dev-1",
      gateId: "gate-1",
      revoked: false,
      lastSyncAt: null,
      clockOffsetMs: null,
    },
  ],
});

describe("EventStatsSchema", () => {
  it("acepta un reporte completo", () => {
    expect(EventStatsSchema.parse(stats())).toEqual(stats());
  });

  it("exige todos los estados y tipos de conflicto en los contadores", () => {
    const bad = stats() as unknown as { scans: { byStatus: Record<string, number> } };
    delete bad.scans.byStatus["FLAGGED"];
    expect(EventStatsSchema.safeParse(bad).success).toBe(false);
  });

  it("rechaza contadores negativos, políticas desconocidas y minutos no ISO", () => {
    expect(
      EventStatsSchema.safeParse({ ...stats(), tickets: { ...stats().tickets, total: -1 } })
        .success,
    ).toBe(false);
    expect(EventStatsSchema.safeParse({ ...stats(), policy: "otra" }).success).toBe(false);
    const g = stats();
    const gate = g.gates[0];
    if (gate) gate.perMinute = [{ minute: "08:02", count: 1 }];
    expect(EventStatsSchema.safeParse(g).success).toBe(false);
  });

  it("`inside` y `direction` pueden ser enteros/cadenas o null", () => {
    const s = stats();
    s.capacity = { event: 100, inside: -2 };
    const gate = s.gates[0];
    if (gate) gate.direction = "out";
    expect(EventStatsSchema.safeParse(s).success).toBe(true);
  });
});
