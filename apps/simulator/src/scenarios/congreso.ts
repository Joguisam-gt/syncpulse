import { createFixture, type Fixture } from "../fixtures.js";
import { fetchStats, makeDevices } from "../common.js";
import type { VirtualDevice } from "../device.js";
import type { Metrics } from "../metrics.js";
import { CONGRESS_END, CONGRESS_START, type SimParams } from "../params.js";
import { mulberry32 } from "../rng.js";
import { Scheduler } from "../scheduler.js";
import type { World } from "../world.js";
import type { Scenario } from "./types.js";

/**
 * Congreso genérico: `attendees` boletos únicos que llegan (pico a mitad) entre 7:45 y 8:30
 * repartidos entre `gates` puertas. Todas pierden la red `offlineMin` minutos desde el inicio;
 * luego sincronizan cada `syncEveryS` s en lotes de `batch`, con un vaciado final.
 */
export async function runCongress(
  world: World,
  params: SimParams,
  metrics: Metrics,
): Promise<{ fixture: Fixture; devices: VirtualDevice[] }> {
  const fixture = await createFixture(world, { gates: params.gates, tickets: params.attendees });
  const offlineUntil = CONGRESS_START + params.offlineMin * 60_000;
  const devices = makeDevices(
    world,
    fixture,
    metrics,
    params,
    fixture.gates.map(() => ({ offline: [[CONGRESS_START, offlineUntil]] as [number, number][] })),
  );

  const rng = mulberry32(params.seed);
  const sched = new Scheduler();
  const span = CONGRESS_END - CONGRESS_START;
  for (const ticket of fixture.tickets) {
    const when = CONGRESS_START + Math.floor(((rng() + rng()) / 2) * span);
    const device = devices[Math.floor(rng() * devices.length)];
    if (device) sched.at(when, () => void device.scan(ticket));
  }
  const tickMs = params.syncEveryS * 1000;
  let last = CONGRESS_START;
  for (let t = CONGRESS_START; t <= CONGRESS_END + 2 * tickMs; t += tickMs) {
    last = t;
    for (const device of devices) {
      sched.at(t, async () => {
        if (device.online() && device.queue.length > 0) await device.sync();
      });
    }
  }
  // Fin del evento: la red vuelve para todos y se vacían las colas pendientes.
  for (const device of devices) {
    sched.at(Math.max(last, offlineUntil) + 1000, async () => {
      await device.sync();
    });
  }
  await sched.run(world);
  return { fixture, devices };
}

export const congreso: Scenario = {
  name: "congreso",
  number: 1,
  title: "Congreso médico 7:45–8:30",
  description:
    "2 000 asistentes, 4 puertas, Wi-Fi caído 40 min, lotes de 200: cada boleto entra una vez y no se pierde nada.",
  defaults: {},
  run: async (world, params, metrics, checks) => {
    const { fixture } = await runCongress(world, params, metrics);
    const s = await fetchStats(world, fixture.eventId);
    const n = params.attendees;
    checks.eq("todos los escaneos enviados quedan ACCEPTED", s.scans.byStatus.ACCEPTED, n);
    checks.eq("0 DUPLICATE_LOST", s.scans.byStatus.DUPLICATE_LOST, 0);
    checks.eq("0 FLAGGED y 0 conflictos", s.scans.byStatus.FLAGGED + s.conflicts.open, 0);
    checks.eq("todos los boletos admitidos", s.tickets.admitted, n);
    checks.eq("0 boletos pendientes", s.tickets.pending, 0);
    checks.eq("un checkin por asistente", s.checkins, n);
    return fixture;
  },
};
