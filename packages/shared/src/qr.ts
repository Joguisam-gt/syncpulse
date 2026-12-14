import { z } from "zod";

/**
 * Formato del QR: `SP1.<payload>.<firma>`
 * - `payload`: base64url (sin relleno) del JSON `{ v, ticketId, eventId, zona }`.
 * - `firma`: base64url de la firma Ed25519 (64 bytes) sobre los bytes ASCII de `SP1.<payload>`.
 * Se firma el texto tal cual viaja, así no hace falta canonicalizar el JSON.
 * Usa WebCrypto (`globalThis.crypto.subtle`), disponible en Node ≥ 22 y navegadores.
 */
export const QR_PREFIX = "SP1";
export const QR_VERSION = 1;

const Id = z.string().min(1).max(128);

export const QrPayloadSchema = z.strictObject({
  v: z.literal(QR_VERSION),
  ticketId: Id,
  eventId: Id,
  zona: z.string().min(1).max(64),
});
export type QrPayload = z.infer<typeof QrPayloadSchema>;

export type QrVerifyFailure = "malformed" | "bad_signature" | "invalid_payload" | "wrong_event";
export type QrVerifyResult =
  { ok: true; payload: QrPayload } | { ok: false; reason: QrVerifyFailure };

export interface QrKeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

const ED25519 = { name: "Ed25519" } as const;
const SIGNATURE_BYTES = 64;
const B64URL = /^[A-Za-z0-9_-]+$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Devuelve `null` si el texto no es base64url válido. */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!B64URL.test(text) || text.length % 4 === 1) return null;
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function generateQrKeyPair(): Promise<QrKeyPair> {
  return (await crypto.subtle.generateKey(ED25519, true, ["sign", "verify"])) as QrKeyPair;
}

/** Clave pública cruda (32 bytes) en base64url, para distribuirla a las puertas. */
export async function exportQrPublicKey(key: CryptoKey): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.exportKey("raw", key)));
}

export async function importQrPublicKey(text: string): Promise<CryptoKey> {
  const raw = fromBase64Url(text);
  if (raw?.length !== 32) throw new TypeError("Clave pública Ed25519 inválida");
  return crypto.subtle.importKey("raw", raw, ED25519, true, ["verify"]);
}

/** Clave privada PKCS#8 en base64url (solo servidor; guardar en variable de entorno). */
export async function exportQrPrivateKey(key: CryptoKey): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.exportKey("pkcs8", key)));
}

export async function importQrPrivateKey(text: string): Promise<CryptoKey> {
  const der = fromBase64Url(text);
  if (!der) throw new TypeError("Clave privada Ed25519 inválida");
  return crypto.subtle.importKey("pkcs8", der, ED25519, false, ["sign"]);
}

export async function signQr(
  payload: Omit<QrPayload, "v">,
  privateKey: CryptoKey,
): Promise<string> {
  const body = QrPayloadSchema.parse({ v: QR_VERSION, ...payload });
  const signed = `${QR_PREFIX}.${toBase64Url(encoder.encode(JSON.stringify(body)))}`;
  const sig = await crypto.subtle.sign(ED25519, privateKey, encoder.encode(signed));
  return `${signed}.${toBase64Url(new Uint8Array(sig))}`;
}

/**
 * Verifica offline un QR. Comprueba la firma antes de interpretar el JSON.
 * Con `expectedEventId`, rechaza QR de otro evento (`wrong_event`).
 */
export async function verifyQr(
  qr: string,
  publicKey: CryptoKey,
  options: { expectedEventId?: string } = {},
): Promise<QrVerifyResult> {
  const parts = qr.split(".");
  if (parts.length !== 3 || parts[0] !== QR_PREFIX) return { ok: false, reason: "malformed" };
  const [, payloadText = "", sigText = ""] = parts;
  const payloadBytes = fromBase64Url(payloadText);
  const sig = fromBase64Url(sigText);
  if (!payloadBytes || sig?.length !== SIGNATURE_BYTES) return { ok: false, reason: "malformed" };

  const signed = encoder.encode(`${QR_PREFIX}.${payloadText}`);
  const valid = await crypto.subtle.verify(ED25519, publicKey, sig, signed);
  if (!valid) return { ok: false, reason: "bad_signature" };

  let json: unknown;
  try {
    json = JSON.parse(decoder.decode(payloadBytes));
  } catch {
    return { ok: false, reason: "invalid_payload" };
  }
  const parsed = QrPayloadSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: "invalid_payload" };
  if (options.expectedEventId !== undefined && parsed.data.eventId !== options.expectedEventId) {
    return { ok: false, reason: "wrong_event" };
  }
  return { ok: true, payload: parsed.data };
}
