import { schema } from "@syncpulse/server";
import { eq } from "drizzle-orm";
import { conflictsOf, deviceAt, fetchStats, makeDevices } from "../common.js";
import { createFixture } from "../fixtures.js";
import { at } from "../world.js";
import type { Scenario } from "./types.js";

export const taller: Scenario = {
  name: "taller",
  number: 7,
  title: "Taller con aforo 100",
  description:
    "Dos puertas admiten 108 personas con aforo 100: los 8 últimos por hora corregida quedan FLAGGED de sobreaforo (entraron, pero tras el límite).",
  defaults: { attendees: 108, capacity: 100, gates: 2 },
  run: async (world, params, metrics, checks) => {
    const fx = await createFixture(world, {
      policy: "capacity",
      capacity: params.capacity,
      gates: 2,
      tickets: params.attendees,
    });
    // B va 1 min atrasada salvo que el caos decida otra cosa.
    const devices = makeDevices(world, fx, metrics, params, [{}, { skewMs: 60_000 }]);
    const a = deviceAt(devices, 0);
    const b = deviceAt(devices, 1);
    for (const t of fx.tickets) {
      world.setNow(at(8) + t.n * 1000);
      (t.n % 2 === 0 ? b : a).scan(t);
    }
    world.setNow(at(9));
    await b.sync(); // B envía primero: todo cabe...
    await a.sync(); // ...y al llegar A se detecta el sobreaforo

    const over = Math.max(0, params.attendees - params.capacity);
    const s = await fetchStats(world, fx.eventId);
    checks.eq("todos entraron (un checkin por asistente)", s.checkins, params.attendees);
    checks.eq("sobreaforo: escaneos FLAGGED", s.scans.byStatus.FLAGGED, over);
    checks.eq(
      "conflictos over_capacity abiertos",
      (await conflictsOf(world, fx.eventId, "over_capacity")).length,
      over,
    );
    checks.eq(
      "dentro del aforo: ACCEPTED",
      s.scans.byStatus.ACCEPTED,
      params.capacity < params.attendees ? params.capacity : params.attendees,
    );
    const flagged = await world.orm
      .select({ ticketId: schema.scans.ticketId })
      .from(schema.scans)
      .where(eq(schema.scans.status, "FLAGGED"));
    const expected = fx.tickets.slice(params.capacity).map((t) => t.ticketId);
    checks.sameList(
      "los FLAGGED son quienes entraron tras el límite (por hora corregida)",
      flagged.map((f) => f.ticketId).sort(),
      [...expected].sort(),
    );
    return fx;
  },
};
