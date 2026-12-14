import { describe, expect, it } from "vitest";
import { formatHlc } from "@syncpulse/shared";
import {
  resolve,
  resolveCapacity,
  resolveTicket,
  type EngineEvent,
  type EngineGate,
  type EngineScan,
} from "../src/conflicts/engine.js";

const T0 = Date.UTC(2026, 4, 1, 8, 0, 0);
const at = (sec: number, node = "n"): string =>
  formatHlc({ wallMs: T0 + sec * 1000, counter: 0, nodeId: node });

let seq = 0;
const scan = (gateId: string, sec: number, ticketId = "t1"): EngineScan => ({
  scanId: `00000000-0000-7000-8000-${String(++seq).padStart(12, "0")}`,
  ticketId,
  gateId,
  correctedHlc: at(sec, gateId.replace(/[^A-Za-z0-9]/g, "")),
});

const gate = (id: string, over: Partial<EngineGate> = {}): EngineGate => ({
  id,
  zone: null,
  direction: null,
  checkpointOrder: null,
  capacity: null,
  ...over,
});
const ev = (policy: EngineEvent["policy"], over: Partial<EngineEvent> = {}): EngineEvent => ({
  policy,
  duplicateWindowS: 120,
  capacity: null,
  ...over,
});
const ticket = { ticketId: "t1", revokedAt: null };
const statusOf = (r: ReturnType<typeof resolveTicket>, s: EngineScan) =>
  r.outcomes.find((o) => o.scanId === s.scanId);

describe("motor: single_entry", () => {
  const gates = [gate("A"), gate("C")];

  it("gana el menor HLC; otra puerta dentro de la ventana → FLAGGED duplicate_gate", () => {
    const a = scan("A", 10);
    const c = scan("C", 40);
    const r = resolveTicket({ event: ev("single_entry"), gates, ticket, scans: [c, a] });
    expect(statusOf(r, a)).toMatchObject({ status: "ACCEPTED", reason: null });
    expect(statusOf(r, c)).toMatchObject({ status: "FLAGGED", reason: "duplicate_gate" });
    expect(r.checkins).toEqual([expect.objectContaining({ scanId: a.scanId, slot: "entry" })]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]?.scanIds).toEqual([a.scanId, c.scanId]);
  });

  it("misma puerta o fuera de ventana → DUPLICATE_LOST", () => {
    const a = scan("A", 10);
    const a2 = scan("A", 20);
    const c = scan("C", 10 + 120); // exactamente la ventana: ya no es duplicado cercano
    const r = resolveTicket({ event: ev("single_entry"), gates, ticket, scans: [a, a2, c] });
    expect(statusOf(r, a2)?.status).toBe("DUPLICATE_LOST");
    expect(statusOf(r, c)?.status).toBe("DUPLICATE_LOST");
    expect(r.conflicts).toHaveLength(0);
  });

  it("revocado: antes de la revocación es válido, después → FLAGGED revoked_late", () => {
    const revoked = { ticketId: "t1", revokedAt: new Date(T0 + 60_000) };
    const before = scan("A", 30);
    const after = scan("A", 90);
    const r = resolveTicket({
      event: ev("single_entry"),
      gates,
      ticket: revoked,
      scans: [after, before],
    });
    expect(statusOf(r, before)?.status).toBe("ACCEPTED");
    expect(statusOf(r, after)).toMatchObject({ status: "FLAGGED", reason: "revoked_late" });
    expect(r.checkins).toHaveLength(1);
  });

  it("revocado antes de todo: nadie gana", () => {
    const revoked = { ticketId: "t1", revokedAt: new Date(T0) };
    const r = resolveTicket({
      event: ev("single_entry"),
      gates,
      ticket: revoked,
      scans: [scan("A", 5)],
    });
    expect(r.checkins).toHaveLength(0);
    expect(r.conflicts[0]?.kind).toBe("revoked_late");
  });

  it("dedupeKey estable: kind:ticket:scanIds ordenados", () => {
    const a = scan("A", 10);
    const c = scan("C", 40);
    const r = resolveTicket({ event: ev("single_entry"), gates, ticket, scans: [a, c] });
    expect(r.conflicts[0]?.dedupeKey).toBe(
      `duplicate_gate:t1:${[a.scanId, c.scanId].sort().join(",")}`,
    );
  });
});

describe("motor: entry_exit", () => {
  const gates = [gate("IN1", { direction: "in" }), gate("IN2"), gate("OUT", { direction: "out" })];
  it("entra, sale, vuelve a entrar; salida sin entrada → out_of_order", () => {
    const s = [
      scan("OUT", 1), // fuera estando fuera
      scan("IN1", 100),
      scan("OUT", 500),
      scan("IN2", 900),
    ];
    const r = resolveTicket({ event: ev("entry_exit"), gates, ticket, scans: s });
    expect(statusOf(r, s[0] as EngineScan)).toMatchObject({
      status: "FLAGGED",
      reason: "out_of_order",
    });
    expect(r.outcomes.filter((o) => o.status === "ACCEPTED")).toHaveLength(3);
    expect(r.checkins.map((c) => c.slot).sort()).toEqual(["in:1", "in:2", "out:1"]);
  });
  it("doble entrada: otra puerta cercana → duplicate_gate, si no DUPLICATE_LOST", () => {
    const g = [gate("IN1"), gate("IN2")];
    const a = scan("IN1", 0);
    const b = scan("IN2", 30);
    const c = scan("IN1", 1000);
    const r = resolveTicket({ event: ev("entry_exit"), gates: g, ticket, scans: [a, b, c] });
    expect(statusOf(r, b)?.reason).toBe("duplicate_gate");
    expect(statusOf(r, c)?.status).toBe("DUPLICATE_LOST");
  });
});

describe("motor: checkpoints", () => {
  const gates = [
    gate("km0", { checkpointOrder: 1 }),
    gate("km5", { checkpointOrder: 2 }),
    gate("meta", { checkpointOrder: 3 }),
  ];
  const event = ev("checkpoints");
  it("en orden: todo ACCEPTED con un slot por checkpoint", () => {
    const s = [scan("km0", 0), scan("km5", 100), scan("meta", 200)];
    const r = resolveTicket({ event, gates, ticket, scans: s });
    expect(r.outcomes.every((o) => o.status === "ACCEPTED")).toBe(true);
    expect(r.checkins.map((c) => c.slot).sort()).toEqual([
      "checkpoint:1",
      "checkpoint:2",
      "checkpoint:3",
    ]);
  });
  it("meta sin km5 → FLAGGED out_of_order (conserva checkin); repetido → DUPLICATE_LOST", () => {
    const m = scan("meta", 200);
    const k0 = scan("km0", 0);
    const k0b = scan("km0", 50);
    const r = resolveTicket({ event, gates, ticket, scans: [m, k0b, k0] });
    expect(statusOf(r, m)).toMatchObject({ status: "FLAGGED", reason: "out_of_order" });
    expect(statusOf(r, k0b)?.status).toBe("DUPLICATE_LOST");
    expect(r.checkins).toHaveLength(2);
  });
  it("km5 con tiempo posterior a meta también deja meta fuera de orden", () => {
    const r = resolveTicket({
      event,
      gates,
      ticket,
      scans: [scan("km0", 0), scan("meta", 100), scan("km5", 200)],
    });
    expect(r.conflicts.map((c) => c.kind)).toEqual(["out_of_order"]);
  });
});

describe("motor: capacity", () => {
  const gates = [gate("A"), gate("B")];
  it("los que superan el aforo global (por HLC corregido) → over_capacity", () => {
    const scans = Array.from({ length: 6 }, (_, i) =>
      scan(i % 2 === 0 ? "A" : "B", i, `t${String(i)}`),
    );
    const tickets = scans.map((s) => ({ ticketId: s.ticketId, revokedAt: null }));
    const r = resolve({
      event: ev("capacity", { capacity: 4 }),
      gates,
      tickets,
      scans: [...scans].reverse(),
    });
    const over = r.outcomes.filter((o) => o.reason === "over_capacity").map((o) => o.ticketId);
    expect(over.sort()).toEqual(["t4", "t5"]);
    expect(r.checkins).toHaveLength(6);
    expect(r.conflicts).toHaveLength(2);
  });
  it("aforo por sala: menor capacity de la zona", () => {
    const g = [gate("A", { zone: "z1", capacity: 2 }), gate("B", { zone: "z1", capacity: 5 })];
    const checkins = [0, 1, 2, 3].map((i) => {
      const s = scan(i % 2 === 0 ? "A" : "B", i, `t${String(i)}`);
      return {
        scanId: s.scanId,
        ticketId: s.ticketId,
        gateId: s.gateId,
        slot: "entry",
        correctedHlc: s.correctedHlc,
      };
    });
    const { over } = resolveCapacity(ev("capacity"), g, checkins);
    expect(over.size).toBe(2);
    expect(over.has(checkins[2]?.scanId ?? "")).toBe(true);
    expect(over.has(checkins[3]?.scanId ?? "")).toBe(true);
  });
});

describe("motor: determinismo", () => {
  function permutations<T>(xs: T[]): T[][] {
    if (xs.length <= 1) return [xs];
    return xs.flatMap((x, i) =>
      permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]),
    );
  }
  it("cualquier orden de entrada da el mismo resultado", () => {
    const gates = [gate("A"), gate("B")];
    const scans = [
      scan("A", 10, "x"),
      scan("B", 40, "x"),
      scan("A", 500, "x"),
      scan("B", 5, "y"),
      scan("A", 6, "y"),
    ];
    const tickets = [
      { ticketId: "x", revokedAt: new Date(T0 + 450_000) },
      { ticketId: "y", revokedAt: null },
    ];
    const input = { event: ev("capacity", { capacity: 3 }), gates, tickets };
    const expected = resolve({ ...input, scans });
    expect(expected.conflicts.length).toBeGreaterThan(0);
    for (const p of permutations(scans)) {
      expect(resolve({ ...input, scans: p })).toEqual(expected);
    }
  });
});
