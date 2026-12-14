import { eq } from "drizzle-orm";
import { ManifestSchema } from "@syncpulse/shared";
import { schema } from "@syncpulse/server";
import {
  conflictsOf,
  deviceAt,
  fetchStats,
  makeDevices,
  scanReason,
  scanStatus,
  ticketAt,
} from "../common.js";
import { createFixture } from "../fixtures.js";
import { at } from "../world.js";
import type { Scenario } from "./types.js";

export const reembolso: Scenario = {
  name: "reembolso",
  number: 5,
  title: "Reembolso de último minuto",
  description:
    "Dos boletos se reembolsan a las 8:01 tras descargar el manifiesto: el escaneado antes (7:59) vale; el escaneado después (8:03) queda FLAGGED revocado tarde.",
  defaults: {},
  run: async (world, params, metrics, checks) => {
    const fx = await createFixture(world, { gates: 1, tickets: 6 });
    const door = deviceAt(makeDevices(world, fx, metrics, params), 0);
    const revoke = (n: number) =>
      world.orm
        .update(schema.tickets)
        .set({ revokedAt: new Date(at(8, 1)) })
        .where(eq(schema.tickets.id, ticketAt(fx, n).ticketId));

    world.setNow(at(7, 55));
    const manifest = ManifestSchema.parse(
      (
        await world.request("GET", `/api/v1/events/${fx.eventId}/manifest`, {
          token: fx.gates[0]?.token ?? "",
        })
      ).body,
    );
    checks.eq(
      "el manifiesto descargado a las 7:55 los da todos por válidos",
      manifest.tickets.filter((t) => t.status === "valid").length,
      6,
    );
    world.setNow(at(7, 59));
    const before = door.scan(ticketAt(fx, 5));
    const normal = door.scan(ticketAt(fx, 1));
    world.setNow(at(8, 1));
    await revoke(4);
    await revoke(5);
    world.setNow(at(8, 3));
    const late = door.scan(ticketAt(fx, 4));
    world.setNow(at(9));
    await door.sync();

    checks.eq(
      "revocado tarde (8:03 > 8:01) → FLAGGED",
      (await scanStatus(world, late.scanId)) ?? "",
      "FLAGGED",
    );
    checks.eq("motivo revoked_late", (await scanReason(world, late.scanId)) ?? "", "revoked_late");
    checks.eq(
      "escaneado antes de la revocación (7:59) → ACCEPTED",
      (await scanStatus(world, before.scanId)) ?? "",
      "ACCEPTED",
    );
    checks.eq(
      "boleto normal → ACCEPTED",
      (await scanStatus(world, normal.scanId)) ?? "",
      "ACCEPTED",
    );
    checks.eq(
      "un conflicto revoked_late",
      (await conflictsOf(world, fx.eventId, "revoked_late")).length,
      1,
    );
    const s = await fetchStats(world, fx.eventId);
    checks.eq("el revocado tarde no cuenta como admitido", s.tickets.admitted, 2);
    checks.eq("2 boletos revocados", s.tickets.revoked, 2);
    return fx;
  },
};
