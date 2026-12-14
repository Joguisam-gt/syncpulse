import { z } from "zod";
import { HlcSchema } from "./hlc.js";
import { ScanStatusSchema } from "./scan-result.js";

export const CONFLICT_KINDS = [
  "duplicate_gate",
  "revoked_late",
  "out_of_order",
  "over_capacity",
] as const;
export const ConflictKindSchema = z.enum(CONFLICT_KINDS);
export type ConflictKind = z.infer<typeof ConflictKindSchema>;

export const CONFLICT_STATUSES = ["open", "resolved"] as const;
export const ConflictStatusSchema = z.enum(CONFLICT_STATUSES);
export type ConflictStatus = z.infer<typeof ConflictStatusSchema>;

/** Sentido de una puerta en la política `entry_exit`. */
export const GATE_DIRECTIONS = ["in", "out"] as const;
export const GateDirectionSchema = z.enum(GATE_DIRECTIONS);
export type GateDirection = z.infer<typeof GateDirectionSchema>;

/** Escaneo implicado en un conflicto. */
export const ConflictScanSchema = z.object({
  scanId: z.uuid(),
  gateId: z.string().min(1).max(128),
  deviceId: z.string().min(1).max(128),
  scannedAt: z.iso.datetime({ offset: true }),
  correctedHlc: HlcSchema,
  status: ScanStatusSchema,
});
export type ConflictScan = z.infer<typeof ConflictScanSchema>;

export const RESOLVE_DECISIONS = ["approve", "deny"] as const;

/** Cuerpo de `POST /conflicts/:id/resolve`. */
export const ResolveConflictRequestSchema = z.object({
  decision: z.enum(RESOLVE_DECISIONS),
  note: z.string().min(1).max(500).optional(),
});
export type ResolveConflictRequest = z.infer<typeof ResolveConflictRequestSchema>;

export const ConflictResolutionSchema = z.object({
  decision: z.enum(RESOLVE_DECISIONS),
  note: z.string().max(500).optional(),
});
export type ConflictResolution = z.infer<typeof ConflictResolutionSchema>;

export const ConflictSchema = z.object({
  id: z.uuid(),
  eventId: z.string().min(1).max(128),
  ticketId: z.string().min(1).max(128),
  kind: ConflictKindSchema,
  status: ConflictStatusSchema,
  scans: z.array(ConflictScanSchema),
  resolution: ConflictResolutionSchema.nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  resolvedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type Conflict = z.infer<typeof ConflictSchema>;

export const ConflictListSchema = z.object({
  eventId: z.string().min(1).max(128),
  conflicts: z.array(ConflictSchema),
});
export type ConflictList = z.infer<typeof ConflictListSchema>;

/** Query de `GET /events/:id/conflicts`; por defecto solo los abiertos. */
export const ConflictQuerySchema = z.object({
  status: z.enum(["open", "resolved", "all"]).default("open"),
});
export type ConflictQuery = z.infer<typeof ConflictQuerySchema>;
