import {
  exportQrPublicKey,
  generateQrKeyPair,
  signQr,
  type EventPolicy,
  type GateDirection,
} from "@syncpulse/shared";
import { hashToken, schema } from "@syncpulse/server";
import { randomToken } from "./rng.js";
import type { World } from "./world.js";

export interface GateSpec {
  id?: string;
  name?: string;
  zone?: string | null;
  direction?: GateDirection | null;
  checkpointOrder?: number | null;
  capacity?: number | null;
}

export interface FixtureSpec {
  eventId?: string;
  name?: string;
  policy?: EventPolicy;
  capacity?: number | null;
  duplicateWindowS?: number;
  /** Número de puertas (`gate-1..N`) o su especificación detallada. */
  gates: number | GateSpec[];
  tickets: number;
  /** Zona del boleto n (1..tickets); por defecto `general`. */
  zonaOf?: (n: number) => string;
  /** Dispositivos adicionales en la puerta `gateIndex` (p. ej. una tablet robada). */
  extraDevices?: { id: string; gateIndex: number }[];
}

export interface DeviceFixture {
  deviceId: string;
  gateId: string;
  token: string;
}

export interface GateFixture extends DeviceFixture {
  name: string;
}

export interface TicketFixture {
  n: number;
  ticketId: string;
  zona: string;
  qr: string;
}

export interface Fixture {
  eventId: string;
  publicKey: string;
  /** Una puerta y su dispositivo principal (`dev-1..N`) por entrada. */
  gates: GateFixture[];
  extraDevices: DeviceFixture[];
  tickets: TicketFixture[];
}

/**
 * Deja la BD limpia y crea evento, puertas, un dispositivo por puerta y los boletos firmados
 * con un par Ed25519 efímero. No reutiliza el seed (IDs fijos, 3 puertas).
 */
export async function createFixture(world: World, spec: FixtureSpec): Promise<Fixture> {
  await world.reset();
  const eventId = spec.eventId ?? "evt-sim";
  const gateSpecs: GateSpec[] =
    typeof spec.gates === "number" ? Array.from({ length: spec.gates }, () => ({})) : spec.gates;

  const pair = await generateQrKeyPair();
  const publicKey = await exportQrPublicKey(pair.publicKey);

  const gates: GateFixture[] = gateSpecs.map((g, i) => ({
    gateId: g.id ?? `gate-${String(i + 1)}`,
    name: g.name ?? `Puerta ${String(i + 1)}`,
    deviceId: `dev-${String(i + 1)}`,
    token: randomToken(),
  }));
  const extraDevices: DeviceFixture[] = (spec.extraDevices ?? []).map((d) => ({
    deviceId: d.id,
    gateId: gates[d.gateIndex]?.gateId ?? "",
    token: randomToken(),
  }));

  const tickets: TicketFixture[] = [];
  for (let n = 1; n <= spec.tickets; n++) {
    const ticketId = `t-${String(n).padStart(5, "0")}`;
    const zona = spec.zonaOf?.(n) ?? "general";
    tickets.push({
      n,
      ticketId,
      zona,
      qr: await signQr({ ticketId, eventId, zona }, pair.privateKey),
    });
  }

  const { orm } = world;
  await orm.insert(schema.events).values({
    id: eventId,
    name: spec.name ?? "Evento simulado",
    publicKey,
    ...(spec.policy ? { policy: spec.policy } : {}),
    ...(spec.capacity !== undefined ? { capacity: spec.capacity } : {}),
    ...(spec.duplicateWindowS !== undefined ? { duplicateWindowS: spec.duplicateWindowS } : {}),
  });
  await orm.insert(schema.gates).values(
    gateSpecs.map((g, i) => ({
      id: gates[i]?.gateId ?? "",
      eventId,
      name: gates[i]?.name ?? "",
      zone: g.zone ?? null,
      checkpointOrder: g.checkpointOrder ?? null,
      capacity: g.capacity ?? null,
      direction: g.direction ?? null,
    })),
  );
  await orm.insert(schema.devices).values(
    [...gates, ...extraDevices].map((d) => ({
      id: d.deviceId,
      eventId,
      gateId: d.gateId,
      name: `Tablet ${d.deviceId}`,
      tokenHash: hashToken(d.token),
    })),
  );
  for (let i = 0; i < tickets.length; i += 500) {
    await orm.insert(schema.tickets).values(
      tickets.slice(i, i + 500).map((t) => ({
        id: t.ticketId,
        eventId,
        zona: t.zona,
      })),
    );
  }
  return { eventId, publicKey, gates, extraDevices, tickets };
}
