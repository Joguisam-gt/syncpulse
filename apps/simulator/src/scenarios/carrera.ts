import { schema } from "@syncpulse/server";
import { conflictsOf, deviceAt, fetchStats, makeDevices } from "../common.js";
import { createFixture } from "../fixtures.js";
import { Scheduler } from "../scheduler.js";
import { at } from "../world.js";
import type { Scenario } from "./types.js";

export const carrera: Scenario = {
  name: "carrera",
  number: 6,
  title: "Carrera 10K sin cobertura",
  description:
    "Puntos km 0, km 5 y meta sin red. Cada 5.º corredor se salta km 5: su meta queda FLAGGED fuera de orden; el resto, ACCEPTED con tiempos ordenados por HLC.",
  defaults: { attendees: 30 },
  run: async (world, params, metrics, checks) => {
    const fx = await createFixture(world, {
      policy: "checkpoints",
      gates: [
        { name: "Km 0", checkpointOrder: 1 },
        { name: "Km 5", checkpointOrder: 2 },
        { name: "Meta", checkpointOrder: 3 },
      ],
      tickets: params.attendees,
    });
    const devices = makeDevices(world, fx, metrics, params);
    const [km0, km5, meta] = [deviceAt(devices, 0), deviceAt(devices, 1), deviceAt(devices, 2)];
    const skipsKm5 = (n: number) => n % 5 === 0;
    const skippers = fx.tickets.filter((t) => skipsKm5(t.n));

    const sched = new Scheduler();
    for (const t of fx.tickets) {
      sched.at(at(9) + t.n * 5000, () => void km0.scan(t));
      if (!skipsKm5(t.n)) sched.at(at(9, 25) + t.n * 5000, () => void km5.scan(t));
      sched.at(at(9, 50) + t.n * 5000, () => void meta.scan(t));
    }
    await sched.run(world);

    // Sin cobertura: llegan primero las metas, luego km 0 y, tarde, km 5.
    world.setNow(at(11));
    await meta.sync();
    await km0.sync();
    const mid = await fetchStats(world, fx.eventId);
    checks.eq(
      "sin km 5 todavía, todas las metas están FLAGGED (fuera de orden)",
      mid.scans.byStatus.FLAGGED,
      params.attendees,
    );
    world.setNow(at(11, 30));
    await km5.sync();

    const s = await fetchStats(world, fx.eventId);
    checks.eq(
      "solo la meta de quienes se saltaron km 5 queda FLAGGED",
      s.scans.byStatus.FLAGGED,
      skippers.length,
    );
    checks.eq(
      "conflictos out_of_order abiertos",
      (await conflictsOf(world, fx.eventId, "out_of_order")).length,
      skippers.length,
    );
    checks.eq("0 DUPLICATE_LOST", s.scans.byStatus.DUPLICATE_LOST, 0);
    checks.eq(
      "checkins: 3 puntos por corredor menos el km 5 saltado",
      s.checkins,
      3 * params.attendees - skippers.length,
    );

    const rows = await world.orm.select().from(schema.checkins);
    const byTicket = new Map<string, { slot: string; correctedHlc: string }[]>();
    for (const r of rows) {
      byTicket.set(r.ticketId, [...(byTicket.get(r.ticketId) ?? []), r]);
    }
    let ordered = 0;
    for (const list of byTicket.values()) {
      const slots = list
        .sort((a, b) => a.correctedHlc.localeCompare(b.correctedHlc))
        .map((c) => c.slot.slice(-1));
      if (slots.join("") === [...slots].sort().join("")) ordered++;
    }
    checks.eq(
      "tiempos de cada corredor ordenados por HLC (km 0 < km 5 < meta)",
      ordered,
      params.attendees,
    );
    return fx;
  },
};
