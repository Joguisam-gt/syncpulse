import { at } from "./world.js";

export const CHAOS_KINDS = ["drop-response", "clock-skew"] as const;
export type ChaosKind = (typeof CHAOS_KINDS)[number];

/** Parámetros de tamaño y caos; cada escenario define sus valores por defecto. */
export interface SimParams {
  gates: number;
  attendees: number;
  /** Minutos sin red desde el inicio del evento (congreso). */
  offlineMin: number;
  batch: number;
  chaos: ChaosKind[];
  seed: number;
  /** Cada cuántos segundos virtuales un dispositivo con red intenta sincronizar. */
  syncEveryS: number;
  /** Aforo (taller). */
  capacity: number;
}

export const BASE_PARAMS: SimParams = {
  gates: 4,
  attendees: 2000,
  offlineMin: 40,
  batch: 200,
  chaos: [],
  seed: 1,
  syncEveryS: 30,
  capacity: 100,
};

/** Probabilidad de perder la respuesta de un intento con el caos `drop-response`. */
export const DROP_P = 0.3;
/** Desfase máximo (±) del reloj de cada dispositivo con el caos `clock-skew`. */
export const MAX_SKEW_MS = 10 * 60_000;

/** Congreso: llegadas entre 7:45 y 8:30. */
export const CONGRESS_START = at(7, 45);
export const CONGRESS_END = at(8, 30);

export function parseChaos(text: string): ChaosKind[] {
  const out: ChaosKind[] = [];
  for (const part of text
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)) {
    const kind = CHAOS_KINDS.find((k) => k === part);
    if (!kind) throw new Error(`Caos desconocido «${part}» (válidos: ${CHAOS_KINDS.join(", ")})`);
    if (!out.includes(kind)) out.push(kind);
  }
  return out;
}
