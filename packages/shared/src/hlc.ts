import { z } from "zod";

/** Reloj lógico híbrido (Kulkarni et al.). Funciones puras: el reloj físico se inyecta. */
export interface Hlc {
  wallMs: number;
  counter: number;
  nodeId: string;
}

const WALL_DIGITS = 13;
const COUNTER_DIGITS = 6;
const MAX_COUNTER = 10 ** COUNTER_DIGITS - 1;
/** Mayor `wallMs` representable (13 dígitos). */
export const MAX_HLC_WALL_MS = 10 ** WALL_DIGITS - 1;
const NODE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HLC_RE = /^(\d{13})-(\d{6})-([A-Za-z0-9_-]{1,64})$/;

/** Serializa a `wallMs(13)-counter(6)-nodeId`; el orden lexicográfico equivale a `compare`. */
export function formatHlc(hlc: Hlc): string {
  const { wallMs, counter, nodeId } = hlc;
  if (!Number.isInteger(wallMs) || wallMs < 0 || wallMs > MAX_HLC_WALL_MS) {
    throw new RangeError("wallMs fuera de rango");
  }
  if (!Number.isInteger(counter) || counter < 0 || counter > MAX_COUNTER) {
    throw new RangeError("counter fuera de rango");
  }
  if (!NODE_ID_RE.test(nodeId)) throw new RangeError("nodeId inválido");
  return `${String(wallMs).padStart(WALL_DIGITS, "0")}-${String(counter).padStart(COUNTER_DIGITS, "0")}-${nodeId}`;
}

/** Parsea el string; devuelve `null` si el formato no es válido. */
export function parseHlc(value: string): Hlc | null {
  const m = HLC_RE.exec(value);
  if (!m) return null;
  const [, wall, counter, nodeId] = m;
  if (wall === undefined || counter === undefined || nodeId === undefined) return null;
  return { wallMs: Number(wall), counter: Number(counter), nodeId };
}

/** Esquema: string con formato HLC válido (se mantiene como string). */
export const HlcSchema = z.string().refine((v) => parseHlc(v) !== null, {
  error: "HLC inválido (esperado wallMs13-counter6-nodeId)",
});

function bump(counter: number): number {
  if (counter + 1 > MAX_COUNTER) throw new RangeError("counter del HLC desbordado");
  return counter + 1;
}

/** Evento local o envío: avanza el reloj dado el tiempo físico `nowMs`. */
export function tick(local: Hlc, nowMs: number): Hlc {
  const wallMs = Math.max(local.wallMs, nowMs);
  const counter = wallMs === local.wallMs ? bump(local.counter) : 0;
  return { wallMs, counter, nodeId: local.nodeId };
}

/** Recepción de un HLC remoto: devuelve el nuevo reloj local (conserva su nodeId). */
export function receive(local: Hlc, remote: Hlc, nowMs: number): Hlc {
  const wallMs = Math.max(local.wallMs, remote.wallMs, nowMs);
  let counter = 0;
  if (wallMs === local.wallMs && wallMs === remote.wallMs) {
    counter = bump(Math.max(local.counter, remote.counter));
  } else if (wallMs === local.wallMs) {
    counter = bump(local.counter);
  } else if (wallMs === remote.wallMs) {
    counter = bump(remote.counter);
  }
  return { wallMs, counter, nodeId: local.nodeId };
}

/** Orden total: wallMs, counter y desempate por nodeId. */
export function compare(a: Hlc, b: Hlc): -1 | 0 | 1 {
  if (a.wallMs !== b.wallMs) return a.wallMs < b.wallMs ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  if (a.nodeId !== b.nodeId) return a.nodeId < b.nodeId ? -1 : 1;
  return 0;
}
