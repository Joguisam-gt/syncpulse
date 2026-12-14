import { schema } from "@syncpulse/server";
import { deviceAt, fetchStats, makeDevices } from "../common.js";
import { createFixture } from "../fixtures.js";
import { at } from "../world.js";
import type { Scenario } from "./types.js";

export const respuestaPerdida: Scenario = {
  name: "respuesta-perdida",
  number: 3,
  title: "Respuesta perdida",
  description:
    "La puerta no recibe la respuesta y reintenta cada lote 3 veces: siempre la misma respuesta y sin duplicar.",
  defaults: { attendees: 20, batch: 10, gates: 1 },
  run: async (world, params, metrics, checks) => {
    const fx = await createFixture(world, { gates: 1, tickets: params.attendees });
    const door = deviceAt(makeDevices(world, fx, metrics, params, [{ dropFirst: 3 }]), 0);
    for (const ticket of fx.tickets) {
      world.setNow(at(8) + ticket.n * 1000);
      door.scan(ticket);
    }
    world.setNow(at(9));
    const outcomes = await door.sync();

    const batches = Math.ceil(params.attendees / params.batch);
    checks.eq(
      "todos los lotes se entregan (200)",
      outcomes.filter((o) => o.status === 200).length,
      batches,
    );
    checks.eq("cada lote se reintentó 3 veces", metrics.retries, 3 * batches);
    checks.eq(
      "las 3 respuestas perdidas por lote se repitieron",
      metrics.droppedResponses,
      3 * batches,
    );
    checks.eq(
      "cada reintento devolvió Idempotent-Replay: true",
      metrics.idempotentReplays,
      3 * batches,
    );
    checks.eq("respuestas idénticas a la original", metrics.nonIdenticalRetries, 0);
    const keys = await world.orm.select().from(schema.idempotencyKeys);
    checks.eq("una sola clave de idempotencia por lote", keys.length, batches);
    const s = await fetchStats(world, fx.eventId);
    checks.eq("sin duplicar escaneos", s.scans.total, params.attendees);
    checks.eq("sin duplicar checkins", s.checkins, params.attendees);
    checks.eq("todo ACCEPTED", s.scans.byStatus.ACCEPTED, params.attendees);
    checks.eq("ningún REPLAY a nivel de escaneo", metrics.replayResults, 0);
    return fx;
  },
};
