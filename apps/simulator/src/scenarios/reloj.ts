import { eq } from "drizzle-orm";
import { schema } from "@syncpulse/server";
import { conflictsOf, deviceAt, fetchStats, makeDevices, scanStatus, ticketAt } from "../common.js";
import { createFixture } from "../fixtures.js";
import { at } from "../world.js";
import type { Scenario } from "./types.js";

const SKEW_MS = 5 * 60_000;

export const reloj: Scenario = {
  name: "reloj",
  number: 4,
  title: "Reloj desfasado",
  description:
    "La tablet A va 5 min atrasada: su escaneo (8:05 reales, 8:00 en su reloj) no debe ganarle a B (8:02) gracias a la corrección por desfase.",
  defaults: {},
  run: async (world, params, metrics, checks) => {
    const fx = await createFixture(world, { gates: 2, tickets: 5 });
    const devices = makeDevices(world, fx, metrics, params, [{ skewMs: SKEW_MS }, { skewMs: 0 }]);
    const a = deviceAt(devices, 0);
    const b = deviceAt(devices, 1);
    const ticket = ticketAt(fx, 1);

    world.setNow(at(8, 2));
    const scanB = b.scan(ticket);
    world.setNow(at(8, 5));
    const scanA = a.scan(ticket);
    checks.check(
      "sin corrección ganaría A (su reloj marca antes que el de B)",
      scanA.scannedAt < scanB.scannedAt,
    );

    world.setNow(at(10));
    await a.sync(); // A llega primero y, en el momento, es el único: ACCEPTED provisional
    await b.sync();

    checks.eq(
      "A pierde pese a su reloj atrasado",
      (await scanStatus(world, scanA.scanId)) ?? "",
      "DUPLICATE_LOST",
    );
    checks.eq(
      "B gana (entró antes en hora real)",
      (await scanStatus(world, scanB.scanId)) ?? "",
      "ACCEPTED",
    );
    const [checkin] = await world.orm.select().from(schema.checkins);
    checks.eq("el único checkin es el de B", checkin?.scanId ?? "", scanB.scanId);
    checks.eq(
      "sin conflictos (no hubo ambigüedad)",
      (await conflictsOf(world, fx.eventId)).length,
      0,
    );
    const [dev] = await world.orm.select().from(schema.devices).where(eq(schema.devices.id, a.id));
    checks.eq("se midió el desfase de A (ms)", dev?.clockOffsetMs ?? 0, SKEW_MS);
    const stats = await fetchStats(world, fx.eventId);
    checks.eq(
      "/stats reporta el desfase de A",
      stats.devices.find((d) => d.deviceId === a.id)?.clockOffsetMs ?? 0,
      SKEW_MS,
    );
    return fx;
  },
};
