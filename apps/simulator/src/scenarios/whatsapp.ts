import { ConflictListSchema } from "@syncpulse/shared";
import { conflictsOf, deviceAt, fetchStats, makeDevices, scanStatus, ticketAt } from "../common.js";
import { createFixture } from "../fixtures.js";
import { at } from "../world.js";
import type { Scenario } from "./types.js";

export const whatsapp: Scenario = {
  name: "whatsapp",
  number: 2,
  title: "QR compartido por WhatsApp",
  description:
    "El mismo QR llega a las puertas A (8:02:10) y C (8:02:40), ambas offline: A gana, C queda FLAGGED y el supervisor lo resuelve.",
  defaults: {},
  run: async (world, params, metrics, checks) => {
    const fx = await createFixture(world, { gates: 3, tickets: 5 });
    const devices = makeDevices(world, fx, metrics, params);
    const a = deviceAt(devices, 0);
    const c = deviceAt(devices, 2);
    const ticket = ticketAt(fx, 1);

    world.setNow(at(8, 2, 10));
    const scanA = a.scan(ticket);
    world.setNow(at(8, 2, 40));
    const scanC = c.scan(ticket);
    world.setNow(at(8, 30));
    await a.sync();
    await c.sync();

    checks.eq(
      "A (8:02:10) queda ACCEPTED",
      (await scanStatus(world, scanA.scanId)) ?? "",
      "ACCEPTED",
    );
    checks.eq(
      "C (8:02:40) queda FLAGGED",
      (await scanStatus(world, scanC.scanId)) ?? "",
      "FLAGGED",
    );
    const list = ConflictListSchema.parse(
      (await world.admin("GET", `/api/v1/events/${fx.eventId}/conflicts`)).body,
    );
    const conflict = list.conflicts[0];
    checks.eq("un conflicto abierto", list.conflicts.length, 1);
    checks.eq("conflicto de tipo duplicate_gate", conflict?.kind ?? "", "duplicate_gate");
    checks.sameList(
      "implica a ambos escaneos (A primero)",
      conflict?.scans.map((s) => s.scanId) ?? [],
      [scanA.scanId, scanC.scanId],
    );
    checks.eq("un solo checkin (el de A)", (await fetchStats(world, fx.eventId)).checkins, 1);

    if (conflict) {
      const url = `/api/v1/conflicts/${conflict.id}/resolve`;
      const resolved = await world.admin("POST", url, { decision: "deny", note: "QR compartido" });
      checks.eq("el supervisor resuelve el conflicto (200)", resolved.status, 200);
      checks.eq(
        "resolver dos veces → 409",
        (await world.admin("POST", url, { decision: "deny" })).status,
        409,
      );
    }
    checks.eq(
      "ningún conflicto abierto tras resolver",
      (await fetchStats(world, fx.eventId)).conflicts.open,
      0,
    );
    checks.eq("el conflicto sigue registrado", (await conflictsOf(world, fx.eventId)).length, 1);
    return fx;
  },
};
