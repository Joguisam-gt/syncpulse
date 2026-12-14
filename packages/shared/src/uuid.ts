/**
 * UUID v7 (48 bits de ms + aleatorio). Solo usa `globalThis.crypto` y `Date.now()`,
 * así funciona igual en Node ≥ 22 y en el navegador. `ms` permite fijar el tiempo (tests).
 */
export function uuidv7(ms: number = Date.now()): string {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(ms / 2 ** (8 * (5 - i))) % 256;
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x70;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  let h = "";
  for (const byte of b) h += byte.toString(16).padStart(2, "0");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
