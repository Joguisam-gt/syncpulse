import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { checkins, conflicts, devices, gates, scans, tickets } from "../src/schema.js";
import { SEED_EVENT_ID, seedTicketId } from "../src/seed.js";
import { hasDb } from "./helpers/db.js";
import { at, createScenarioKit } from "./helpers/scenario.js";

const kit = createScenarioKit();
const { ctx } = kit;

const scanRow = async (scanId: string) =>
  (await ctx.orm.select().from(scans).where(eq(scans.scanId, scanId)))[0];
const allConflicts = () => ctx.orm.select().from(conflicts);
const allCheckins = () => ctx.orm.select().from(checkins);

describe.skipIf(!hasDb)("escenarios de conflictos (Fase 4)", () => {
  beforeEach(() => {
    kit.nowMs = at(10);
    kit.skew = {};
  });
  afterAll(ctx.close);

  describe("escenario 2: QR compartido por WhatsApp", () => {
    beforeEach(() => kit.setup());

    it("A (8:02:10) gana y C (8:02:40) queda FLAGGED duplicate_gate", async () => {
      const a = kit.scan("dev-a", 3, at(8, 2, 10));
      const c = kit.scan("dev-c", 3, at(8, 2, 40));
      expect((await kit.send("dev-a", [a]))[0]?.status).toBe("ACCEPTED");
      const [rc] = await kit.send("dev-c", [c]);
      expect(rc).toMatchObject({ status: "FLAGGED", reason: "duplicate_gate" });

      expect((await scanRow(a.scanId))?.status).toBe("ACCEPTED");
      expect(await allCheckins()).toEqual([expect.objectContaining({ scanId: a.scanId })]);
      const cs = await allConflicts();
      expect(cs).toHaveLength(1);
      expect(cs[0]).toMatchObject({
        kind: "duplicate_gate",
        status: "open",
        ticketId: seedTicketId(3),
      });
      expect(cs[0]?.scanIds).toEqual([a.scanId, c.scanId]);
    });

    it("si C sincroniza primero, al llegar A se recalcula: A gana y C pasa a FLAGGED", async () => {
      const a = kit.scan("dev-a", 3, at(8, 2, 10));
      const c = kit.scan("dev-c", 3, at(8, 2, 40));
      expect((await kit.send("dev-c", [c]))[0]?.status).toBe("ACCEPTED");
      expect((await kit.send("dev-a", [a]))[0]?.status).toBe("ACCEPTED");
      expect((await scanRow(c.scanId))?.status).toBe("FLAGGED");
      expect((await scanRow(c.scanId))?.reason).toBe("duplicate_gate");
      const [ck] = await allCheckins();
      expect(ck?.scanId).toBe(a.scanId);
      expect(await allCheckins()).toHaveLength(1);
      expect(await allConflicts()).toHaveLength(1);
      // REPLAY devuelve el estado vigente.
      const [replay] = await kit.send("dev-c", [c]);
      expect(replay).toMatchObject({ status: "REPLAY", reason: "FLAGGED" });
    });

    it("lotes simultáneos de dos puertas sobre el mismo boleto → un solo ganador", async () => {
      const a = kit.scan("dev-a", 3, at(8, 2, 10));
      const c = kit.scan("dev-c", 3, at(8, 2, 40));
      const [ra, rc] = await Promise.all([kit.post("dev-a", [a]), kit.post("dev-c", [c])]);
      expect([ra.status, rc.status]).toEqual([200, 200]);
      expect(await allCheckins()).toHaveLength(1);
      expect((await allCheckins())[0]?.scanId).toBe(a.scanId);
      expect((await scanRow(c.scanId))?.status).toBe("FLAGGED");
      expect(await allConflicts()).toHaveLength(1);
    });
  });

  describe("escenario 4: reloj desfasado", () => {
    beforeEach(() => kit.setup());

    it("tablet 5 min atrasada no gana injustamente", async () => {
      kit.skew["dev-a"] = 5 * 60_000;
      // Hora real: B entra a las 8:02:00; A a las 8:05:00 (su reloj marca 8:00:00).
      const b = kit.scan("dev-b", 1, at(8, 2));
      const a = kit.scan("dev-a", 1, at(8, 5));
      expect(a.scannedAt).toBe(new Date(at(8, 0)).toISOString()); // sin corrección ganaría A
      expect((await kit.send("dev-a", [a]))[0]?.status).toBe("ACCEPTED");
      expect((await kit.send("dev-b", [b]))[0]?.status).toBe("ACCEPTED");

      expect((await scanRow(a.scanId))?.status).toBe("DUPLICATE_LOST");
      expect((await scanRow(a.scanId))?.clockOffsetMs).toBe(5 * 60_000);
      expect((await allCheckins())[0]?.scanId).toBe(b.scanId);
      expect(await allConflicts()).toHaveLength(0);
      const [dev] = await ctx.orm.select().from(devices).where(eq(devices.id, "dev-a"));
      expect(dev?.clockOffsetMs).toBe(5 * 60_000);
      expect(dev?.clockSyncedAt).toEqual(new Date(kit.nowMs));
    });

    it("el HLC corregido se guarda y usa la hora real", async () => {
      kit.skew["dev-a"] = 5 * 60_000;
      const a = kit.scan("dev-a", 2, at(8, 5));
      await kit.send("dev-a", [a]);
      expect((await scanRow(a.scanId))?.correctedHlc.slice(0, 13)).toBe(String(at(8, 5)));
    });
  });

  describe("escenario 5: reembolso de último minuto", () => {
    beforeEach(() => kit.setup());

    it("revocado tras descargar el manifiesto → FLAGGED revoked_late", async () => {
      // El boleto 4 se reembolsa a las 8:01; la puerta aún lo tenía como válido.
      await ctx.orm
        .update(tickets)
        .set({ revokedAt: new Date(at(8, 1)) })
        .where(eq(tickets.id, seedTicketId(4)));
      const late = kit.scan("dev-a", 4, at(8, 3));
      const early = kit.scan("dev-a", 5, at(7, 59));
      await ctx.orm
        .update(tickets)
        .set({ revokedAt: new Date(at(8, 1)) })
        .where(eq(tickets.id, seedTicketId(5)));
      const res = await kit.send("dev-a", [late, early]);
      expect(res[0]).toMatchObject({ status: "FLAGGED", reason: "revoked_late" });
      expect(res[1]?.status).toBe("ACCEPTED"); // antes de la revocación: válido
      const cs = await allConflicts();
      expect(cs).toHaveLength(1);
      expect(cs[0]).toMatchObject({ kind: "revoked_late", ticketId: seedTicketId(4) });
      expect(await allCheckins()).toHaveLength(1);
    });
  });

  describe("escenario 6: carrera 10K sin cobertura", () => {
    beforeEach(async () => {
      await kit.setup({ policy: "checkpoints" });
      for (const [id, order] of [
        ["gate-a", 1],
        ["gate-b", 2],
        ["gate-c", 3],
      ] as const) {
        await ctx.orm.update(gates).set({ checkpointOrder: order }).where(eq(gates.id, id));
      }
    });

    it("meta sin km 5 → FLAGGED out_of_order; al llegar km 5 tarde se recalcula", async () => {
      const km0 = kit.scan("dev-a", 1, at(9, 0, 0));
      const meta = kit.scan("dev-c", 1, at(9, 50, 0));
      const km5 = kit.scan("dev-b", 1, at(9, 25, 0));

      const res = await kit.send("dev-c", [meta]);
      expect(res[0]).toMatchObject({ status: "FLAGGED", reason: "out_of_order" });
      await kit.send("dev-a", [km0]);
      expect((await scanRow(meta.scanId))?.status).toBe("FLAGGED");
      let open = await ctx.orm.select().from(conflicts).where(eq(conflicts.status, "open"));
      expect(open).toHaveLength(1);
      expect(open[0]).toMatchObject({ kind: "out_of_order", scanIds: [meta.scanId] });

      // Llega km 5 con retraso: el conflicto abierto desaparece y meta queda ACCEPTED.
      expect((await kit.send("dev-b", [km5]))[0]?.status).toBe("ACCEPTED");
      expect((await scanRow(meta.scanId))?.status).toBe("ACCEPTED");
      open = await ctx.orm.select().from(conflicts).where(eq(conflicts.status, "open"));
      expect(open).toHaveLength(0);
      expect(await allConflicts()).toHaveLength(0);

      // Tiempos ordenados por HLC corregido.
      const ck = await allCheckins();
      expect(
        ck.sort((x, y) => x.correctedHlc.localeCompare(y.correctedHlc)).map((c) => c.slot),
      ).toEqual(["checkpoint:1", "checkpoint:2", "checkpoint:3"]);
    });

    it("un checkpoint repetido → DUPLICATE_LOST", async () => {
      const first = kit.scan("dev-a", 2, at(9, 0, 0));
      const again = kit.scan("dev-a", 2, at(9, 5, 0));
      const res = await kit.send("dev-a", [again, first]);
      expect(res.map((r) => r.status)).toEqual(["DUPLICATE_LOST", "ACCEPTED"]);
    });

    it("puerta sin orden de checkpoint → REJECTED not_checkpoint", async () => {
      await ctx.orm.update(gates).set({ checkpointOrder: null }).where(eq(gates.id, "gate-a"));
      const res = await kit.send("dev-a", [kit.scan("dev-a", 3, at(9))]);
      expect(res[0]).toMatchObject({ status: "REJECTED", reason: "not_checkpoint" });
    });
  });

  describe("escenario 7: taller con aforo 100", () => {
    it("108 entradas por dos puertas → 8 FLAGGED over_capacity, los últimos por HLC corregido", async () => {
      await kit.setup({ policy: "capacity", eventCapacity: 100, tickets: 108 });
      kit.skew["dev-b"] = 60_000; // el reloj de B va 1 min atrasado
      const list = (dev: string, parity: number) =>
        Array.from({ length: 108 }, (_, i) => i + 1)
          .filter((n) => n % 2 === parity)
          .map((n) => kit.scan(dev, n, at(8, 0) + n * 1000));
      // B envía primero (todo cabe), luego A.
      const rb = await kit.send("dev-b", list("dev-b", 0));
      expect(rb.every((r) => r.status === "ACCEPTED")).toBe(true);
      const ra = await kit.send("dev-a", list("dev-a", 1));
      expect(ra.filter((r) => r.status === "FLAGGED")).toHaveLength(
        ra.filter((r) => r.reason === "over_capacity").length,
      );

      const flagged = await ctx.orm
        .select()
        .from(scans)
        .where(and(eq(scans.eventId, SEED_EVENT_ID), eq(scans.status, "FLAGGED")));
      expect(flagged.map((s) => s.ticketId).sort()).toEqual(
        Array.from({ length: 8 }, (_, i) => seedTicketId(101 + i)).sort(),
      );
      expect(flagged.every((s) => s.reason === "over_capacity")).toBe(true);
      expect(await allCheckins()).toHaveLength(108); // todos entraron
      const cs = await allConflicts();
      expect(cs).toHaveLength(8);
      expect(cs.every((c) => c.kind === "over_capacity" && c.status === "open")).toBe(true);
    });

    it("aforo por sala: la sala con menor capacity limita a sus puertas", async () => {
      await kit.setup({ policy: "capacity" });
      await ctx.orm
        .update(gates)
        .set({ zone: "general", capacity: 3 })
        .where(eq(gates.id, "gate-a"));
      await ctx.orm.update(gates).set({ zone: "general" }).where(eq(gates.id, "gate-b"));
      const mk = (n: number) => kit.scan(n % 2 ? "dev-a" : "dev-b", n, at(8) + n * 1000);
      await kit.send("dev-a", [1, 3, 5].map(mk));
      await kit.send("dev-b", [2, 4].map(mk));
      const flagged = await ctx.orm.select().from(scans).where(eq(scans.status, "FLAGGED"));
      expect(flagged.map((s) => s.ticketId).sort()).toEqual([seedTicketId(4), seedTicketId(5)]);
    });
  });

  describe("política entry_exit", () => {
    it("entra, sale y vuelve a entrar; salir estando fuera → FLAGGED out_of_order", async () => {
      await kit.setup({ policy: "entry_exit" });
      await ctx.orm.update(gates).set({ direction: "out" }).where(eq(gates.id, "gate-b"));
      const in1 = kit.scan("dev-a", 1, at(8, 10));
      const in2 = kit.scan("dev-a", 1, at(9, 30));
      const outEarly = kit.scan("dev-b", 1, at(8, 0)); // salida sin haber entrado
      const out1 = kit.scan("dev-b", 1, at(9, 0));
      const ra = await kit.send("dev-a", [in1, in2]);
      expect(ra.map((r) => r.status)).toEqual(["ACCEPTED", "DUPLICATE_LOST"]);
      const rb = await kit.send("dev-b", [outEarly, out1]);
      expect(rb[0]).toMatchObject({ status: "FLAGGED", reason: "out_of_order" });
      expect(rb[1]?.status).toBe("ACCEPTED");
      // Al llegar la salida, el segundo ingreso deja de ser duplicado.
      expect((await scanRow(in2.scanId))?.status).toBe("ACCEPTED");
      expect((await allCheckins()).map((c) => c.slot).sort()).toEqual(["in:1", "in:2", "out:1"]);
      expect((await allConflicts()).map((c) => c.kind)).toEqual(["out_of_order"]);
    });
  });

  describe("escenario 8: tablet robada", () => {
    beforeEach(() => kit.setup());

    it("dispositivo revocado → 401 en lotes posteriores", async () => {
      const ok = await kit.post("dev-a", [kit.scan("dev-a", 1, at(8))]);
      expect(ok.status).toBe(200);
      const stolen = await kit.post("dev-stolen", [kit.scan("dev-stolen", 2, at(8))]);
      expect(stolen.status).toBe(401);
      // Revocar un dispositivo activo corta también sus lotes siguientes.
      await ctx.orm.update(devices).set({ revokedAt: new Date() }).where(eq(devices.id, "dev-a"));
      const after = await kit.post("dev-a", [kit.scan("dev-a", 3, at(8))]);
      expect(after.status).toBe(401);
      expect(await allCheckins()).toHaveLength(1);
    });
  });
});
