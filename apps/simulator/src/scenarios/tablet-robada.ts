import { eq } from "drizzle-orm";
import { schema } from "@syncpulse/server";
import { deviceAt, fetchStats, makeDevices, ticketAt } from "../common.js";
import { VirtualDevice } from "../device.js";
import { createFixture } from "../fixtures.js";
import { mulberry32 } from "../rng.js";
import { at } from "../world.js";
import type { Scenario } from "./types.js";

export const tabletRobada: Scenario = {
  name: "tablet-robada",
  number: 8,
  title: "Tablet robada",
  description:
    "Se revoca una tablet con escaneos pendientes y luego otra puerta: sus lotes posteriores reciben 401 y no entra nada.",
  defaults: {},
  run: async (world, params, metrics, checks) => {
    const fx = await createFixture(world, {
      gates: 2,
      tickets: 6,
      extraDevices: [{ id: "dev-stolen", gateIndex: 0 }],
    });
    const a = deviceAt(makeDevices(world, fx, metrics, params), 0);
    const extra = fx.extraDevices[0];
    if (!extra) throw new Error("falta el dispositivo extra");
    const stolen = new VirtualDevice(world, extra, metrics, { rng: mulberry32(params.seed) });
    const revoke = (deviceId: string) =>
      world.orm
        .update(schema.devices)
        .set({ revokedAt: new Date(world.nowMs()) })
        .where(eq(schema.devices.id, deviceId));

    world.setNow(at(8));
    const ok1 = a.scan(ticketAt(fx, 1));
    const ok2 = a.scan(ticketAt(fx, 2));
    world.setNow(at(8, 5));
    const loot = stolen.scan(ticketAt(fx, 3));
    world.setNow(at(8, 15));
    await revoke(stolen.id); // se reporta el robo antes de que recupere la red
    world.setNow(at(8, 20));
    const stolenOut = await stolen.sync();
    const aOut = await a.sync();
    world.setNow(at(8, 30));
    await revoke(a.id);
    world.setNow(at(8, 35));
    a.scan(ticketAt(fx, 4));
    const afterOut = await a.sync();

    checks.eq("lote de la tablet robada → 401", stolenOut[0]?.status ?? 0, 401);
    checks.eq("lote de A antes de revocarla → 200", aOut[0]?.status ?? 0, 200);
    checks.eq("lote de A tras revocarla → 401", afterOut[0]?.status ?? 0, 401);
    checks.eq("dos respuestas 401 en total", metrics.httpErrors[401] ?? 0, 2);
    checks.eq("los escaneos rechazados siguen en la cola de la tablet", stolen.queue.length, 1);
    const s = await fetchStats(world, fx.eventId);
    checks.eq("solo entraron los 2 escaneos de A previos a la revocación", s.checkins, 2);
    checks.eq("no hay rastro del botín en scans", s.scans.total, 2);
    checks.check(
      "los escaneos de la tablet robada no se procesaron",
      !metrics.delivered.has(loot.scanId) &&
        metrics.delivered.has(ok1.scanId) &&
        metrics.delivered.has(ok2.scanId),
    );
    checks.eq(
      "/stats marca ambos dispositivos como revocados",
      s.devices.filter((d) => d.revoked).length,
      2,
    );
    return fx;
  },
};
