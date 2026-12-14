import { z } from "zod";
import { GateDirectionSchema } from "./conflict.js";
import { EventPolicySchema } from "./policy.js";

export const ManifestTicketSchema = z.object({
  ticketId: z.string().min(1).max(128),
  zona: z.string().min(1).max(64),
  status: z.enum(["valid", "revoked"]),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type ManifestTicket = z.infer<typeof ManifestTicketSchema>;

/** Puerta del dispositivo autenticado (null si el dispositivo no tiene puerta). */
export const ManifestGateSchema = z.object({
  gateId: z.string().min(1).max(128),
  zone: z.string().min(1).max(64).nullable(),
  direction: GateDirectionSchema,
});
export type ManifestGate = z.infer<typeof ManifestGateSchema>;

/** Manifiesto incremental; los cursores son strings opacos para el cliente. */
export const ManifestSchema = z.object({
  eventId: z.string().min(1).max(128),
  /** Clave pública Ed25519 cruda (base64url) del evento, para verificar QRs sin red. */
  publicKey: z.string().min(1).max(256),
  policy: EventPolicySchema,
  gate: ManifestGateSchema.nullable(),
  cursor: z.string().max(256),
  nextCursor: z.string().min(1).max(256),
  tickets: z.array(ManifestTicketSchema),
});
export type Manifest = z.infer<typeof ManifestSchema>;
