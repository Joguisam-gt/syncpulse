import {
  exportQrPublicKey,
  generateQrKeyPair,
  importQrPrivateKey,
  signQr,
} from "@syncpulse/shared";
import { hashToken } from "./auth.js";
import type { Db } from "./db.js";
import { devices, events, gates, tickets } from "./schema.js";

/** IDs fijos del seed (reproducible). */
export const SEED_EVENT_ID = "evt-congreso-2026";
export const SEED_GATES = [
  { id: "gate-a", name: "Puerta A", zone: "general" },
  { id: "gate-b", name: "Puerta B", zone: "general" },
  { id: "gate-c", name: "Puerta C (VIP)", zone: "vip" },
] as const;
export const SEED_DEVICES = [
  { id: "dev-a", gateId: "gate-a", name: "Tablet A" },
  { id: "dev-b", gateId: "gate-b", name: "Tablet B" },
  { id: "dev-c", gateId: "gate-c", name: "Tablet C" },
] as const;
export const SEED_REVOKED_DEVICE = { id: "dev-stolen", gateId: "gate-a", name: "Tablet robada" };

/**
 * Token de los dispositivos del seed: SOLO desarrollo, público a propósito.
 * Los dispositivos reales se parean con `POST /api/v1/devices/pair`.
 */
export const seedDeviceToken = (deviceId: string): string => `seed-token-${deviceId}`;

export const seedTicketId = (n: number): string => `tkt-${String(n).padStart(4, "0")}`;

export interface SeedOptions {
  /** Clave privada Ed25519 PKCS#8 base64url y su pública cruda; ambas o ninguna. */
  privateKey?: string | undefined;
  publicKey?: string | undefined;
  /** Número de boletos (por defecto 50; el último queda revocado). */
  tickets?: number;
  /** Cada cuántos boletos hay uno `vip` (por defecto 5; 0 = todos `general`). */
  vipEvery?: number;
  /** Si el último boleto queda revocado (por defecto true). */
  revokeLast?: boolean;
  /** Política del evento (por defecto `single_entry`). */
  policy?: (typeof events.$inferInsert)["policy"];
  /** Aforo global del evento (por defecto sin límite). */
  eventCapacity?: number | null;
  /** Ventana de `duplicate_gate` en segundos (por defecto la de la BD, 120). */
  duplicateWindowS?: number;
}

export interface SeedResult {
  eventId: string;
  publicKey: string;
  /** Solo si se generó una clave nueva porque no había en el entorno. */
  generatedPrivateKey?: string;
  qrs: { ticketId: string; zona: string; qr: string }[];
}

/** Siembra la BD de forma idempotente: repetirlo no duplica ni cambia los cursores. */
export async function seedDatabase(db: Db, options: SeedOptions = {}): Promise<SeedResult> {
  const count = options.tickets ?? 50;
  const vipEvery = options.vipEvery ?? 5;
  const revokeLast = options.revokeLast ?? true;
  if (Boolean(options.privateKey) !== Boolean(options.publicKey)) {
    throw new Error("QR_PRIVATE_KEY y QR_PUBLIC_KEY deben definirse juntas (o ninguna).");
  }

  let publicKey: string;
  let privateKey: CryptoKey;
  let generatedPrivateKey: string | undefined;
  if (options.privateKey && options.publicKey) {
    publicKey = options.publicKey;
    privateKey = await importQrPrivateKey(options.privateKey);
  } else {
    const pair = await generateQrKeyPair();
    publicKey = await exportQrPublicKey(pair.publicKey);
    privateKey = pair.privateKey;
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    generatedPrivateKey = Buffer.from(pkcs8).toString("base64url");
  }

  const qrs: SeedResult["qrs"] = [];
  const ticketRows: (typeof tickets.$inferInsert)[] = [];
  for (let n = 1; n <= count; n++) {
    const ticketId = seedTicketId(n);
    const zona = vipEvery > 0 && n % vipEvery === 0 ? "vip" : "general";
    qrs.push({
      ticketId,
      zona,
      qr: await signQr({ ticketId, eventId: SEED_EVENT_ID, zona }, privateKey),
    });
    ticketRows.push({
      id: ticketId,
      eventId: SEED_EVENT_ID,
      zona,
      revokedAt: revokeLast && n === count ? new Date("2026-01-01T00:00:00Z") : null,
    });
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(events)
      .values({
        id: SEED_EVENT_ID,
        name: "Congreso Médico 2026",
        publicKey,
        ...(options.policy ? { policy: options.policy } : {}),
        ...(options.eventCapacity !== undefined ? { capacity: options.eventCapacity } : {}),
        ...(options.duplicateWindowS !== undefined
          ? { duplicateWindowS: options.duplicateWindowS }
          : {}),
      })
      .onConflictDoUpdate({ target: events.id, set: { publicKey } });
    await tx
      .insert(gates)
      .values(SEED_GATES.map((g) => ({ ...g, eventId: SEED_EVENT_ID })))
      .onConflictDoNothing();
    const allDevices = [
      ...SEED_DEVICES.map((d) => ({ ...d, revokedAt: null })),
      { ...SEED_REVOKED_DEVICE, revokedAt: new Date("2026-01-01T00:00:00Z") },
    ];
    await tx
      .insert(devices)
      .values(
        allDevices.map((d) => ({
          ...d,
          eventId: SEED_EVENT_ID,
          tokenHash: hashToken(seedDeviceToken(d.id)),
        })),
      )
      .onConflictDoNothing();
    // onConflictDoNothing: no toca filas existentes, así `updated_seq` no se mueve al re-sembrar.
    for (let i = 0; i < ticketRows.length; i += 500) {
      await tx
        .insert(tickets)
        .values(ticketRows.slice(i, i + 500))
        .onConflictDoNothing();
    }
  });

  return {
    eventId: SEED_EVENT_ID,
    publicKey,
    qrs,
    ...(generatedPrivateKey ? { generatedPrivateKey } : {}),
  };
}
