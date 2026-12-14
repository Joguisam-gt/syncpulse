import { z } from "zod";
import { ConflictKindSchema, GateDirectionSchema } from "./conflict.js";
import { EventPolicySchema } from "./policy.js";
import { ScanStatusSchema } from "./scan-result.js";

const Id = z.string().min(1).max(128);
const Count = z.int().nonnegative();

/** Ingresos de una puerta en un minuto (inicio del minuto, hora corregida). */
export const MinuteCountSchema = z.object({
  minute: z.iso.datetime({ offset: true }),
  count: Count,
});

export const GateStatsSchema = z.object({
  gateId: Id,
  name: z.string(),
  direction: GateDirectionSchema.nullable(),
  accepted: Count,
  flagged: Count,
  duplicateLost: Count,
  rejected: Count,
  perMinute: z.array(MinuteCountSchema),
});
export type GateStats = z.infer<typeof GateStatsSchema>;

export const DeviceStatsSchema = z.object({
  deviceId: Id,
  gateId: Id.nullable(),
  revoked: z.boolean(),
  lastSyncAt: z.iso.datetime({ offset: true }).nullable(),
  clockOffsetMs: z.int().nullable(),
});
export type DeviceStats = z.infer<typeof DeviceStatsSchema>;

/** Respuesta de `GET /events/:id/stats`. */
export const EventStatsSchema = z.object({
  eventId: Id,
  policy: EventPolicySchema,
  generatedAt: z.iso.datetime({ offset: true }),
  tickets: z.object({
    total: Count,
    valid: Count,
    revoked: Count,
    /** Boletos distintos con al menos un checkin. */
    admitted: Count,
    /** Boletos no revocados sin checkin. */
    pending: Count,
  }),
  scans: z.object({
    total: Count,
    byStatus: z.record(ScanStatusSchema, Count),
  }),
  checkins: Count,
  conflicts: z.object({
    open: Count,
    resolved: Count,
    byKind: z.record(ConflictKindSchema, Count),
  }),
  capacity: z.object({
    event: Count.nullable(),
    /** Solo en `entry_exit` (entradas − salidas); si no, `null`. */
    inside: z.int().nullable(),
  }),
  gates: z.array(GateStatsSchema),
  devices: z.array(DeviceStatsSchema),
});
export type EventStats = z.infer<typeof EventStatsSchema>;
