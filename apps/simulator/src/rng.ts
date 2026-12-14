import { randomBytes } from "node:crypto";

/** Generador pseudoaleatorio en [0, 1). */
export type Rng = () => number;

/** mulberry32: PRNG determinista de 32 bits; misma semilla, misma simulación. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Entero uniforme en [min, max] (ambos incluidos). */
export const randInt = (rng: Rng, min: number, max: number): number =>
  min + Math.floor(rng() * (max - min + 1));

/** UUID v7 con el tiempo dado y el resto aleatorio del PRNG (reproducible). */
export function uuidv7(ms: number, rng: Rng): string {
  const b = new Uint8Array(16);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) % 256;
  for (let i = 6; i < 16; i++) b[i] = Math.floor(rng() * 256);
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = Buffer.from(b).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Token opaco para dispositivos (no necesita ser reproducible). */
export const randomToken = (): string => randomBytes(32).toString("base64url");
