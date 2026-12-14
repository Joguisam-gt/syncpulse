import { and, eq } from "drizzle-orm";
import { schema } from "@syncpulse/server";
import { EventStatsSchema, type EventStats, type ScanStatus } from "@syncpulse/shared";
import { VirtualDevice } from "./device.js";
import type { Fixture } from "./fixtures.js";
import type { Metrics } from "./metrics.js";
import { DROP_P, MAX_SKEW_MS, type SimParams } from "./params.js";
import { mulberry32, randInt } from "./rng.js";
import type { World } from "./world.js";

export async function fetchStats(world: World, eventId: string): Promise<EventStats> {
  const res = await world.admin("GET", `/api/v1/events/${eventId}/stats`);
  if (res.status !== 200) throw new Error(`GET stats respondió ${String(res.status)}`);
  return EventStatsSchema.parse(res.body);
}

/** Estado vigente de un escaneo en la BD (puede cambiar al recalcular). */
export async function scanStatus(world: World, scanId: string): Promise<ScanStatus | undefined> {
  const [row] = await world.orm
    .select({ status: schema.scans.status })
    .from(schema.scans)
    .where(eq(schema.scans.scanId, scanId));
  return row?.status;
}

export async function scanReason(world: World, scanId: string): Promise<string | null> {
  const [row] = await world.orm
    .select({ reason: schema.scans.reason })
    .from(schema.scans)
    .where(eq(schema.scans.scanId, scanId));
  return row?.reason ?? null;
}

export async function conflictsOf(world: World, eventId: string, kind?: string) {
  const rows = await world.orm
    .select()
    .from(schema.conflicts)
    .where(
      and(
        eq(schema.conflicts.eventId, eventId),
        kind === undefined
          ? undefined
          : eq(schema.conflicts.kind, kind as (typeof schema.conflicts.kind.enumValues)[number]),
      ),
    );
  return rows;
}

export interface DeviceExtras {
  skewMs?: number;
  offline?: [number, number][];
  dropFirst?: number;
  batchSize?: number;
}

/**
 * Crea los dispositivos virtuales de las puertas del fixture. El caos `clock-skew` da a cada
 * uno un desfase aleatorio (±10 min) salvo que `extras[i].skewMs` lo fije el escenario;
 * `drop-response` les da probabilidad de perder respuestas.
 */
export function makeDevices(
  world: World,
  fixture: Fixture,
  metrics: Metrics,
  params: SimParams,
  extras: DeviceExtras[] = [],
): VirtualDevice[] {
  const skewRng = mulberry32(params.seed ^ 0x5eed);
  return fixture.gates.map((gate, i) => {
    const extra = extras[i] ?? {};
    const randomSkew = params.chaos.includes("clock-skew")
      ? randInt(skewRng, -MAX_SKEW_MS, MAX_SKEW_MS)
      : 0;
    return new VirtualDevice(world, gate, metrics, {
      skewMs: extra.skewMs ?? randomSkew,
      batchSize: extra.batchSize ?? params.batch,
      ...(extra.offline ? { offline: extra.offline } : {}),
      ...(extra.dropFirst === undefined ? {} : { dropFirst: extra.dropFirst }),
      dropP: params.chaos.includes("drop-response") ? DROP_P : 0,
      rng: mulberry32(params.seed * 7919 + i + 1),
    });
  });
}

export function deviceAt(devices: VirtualDevice[], i: number): VirtualDevice {
  const d = devices[i];
  if (!d) throw new Error(`no hay dispositivo ${String(i)}`);
  return d;
}

export function ticketAt(fixture: Fixture, n: number) {
  const t = fixture.tickets[n - 1];
  if (!t) throw new Error(`no hay boleto ${String(n)}`);
  return t;
}
