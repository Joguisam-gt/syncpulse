import { z } from "zod";

export const SCAN_STATUSES = [
  "ACCEPTED",
  "REPLAY",
  "DUPLICATE_LOST",
  "REJECTED",
  "FLAGGED",
] as const;
export const ScanStatusSchema = z.enum(SCAN_STATUSES);
export type ScanStatus = z.infer<typeof ScanStatusSchema>;

/** `reason` es obligatorio para REJECTED y FLAGGED. */
export const ScanResultSchema = z
  .object({
    scanId: z.uuidv7(),
    status: ScanStatusSchema,
    reason: z.string().min(1).max(500).optional(),
  })
  .refine((r) => (r.status !== "REJECTED" && r.status !== "FLAGGED") || r.reason !== undefined, {
    error: "reason es obligatorio para REJECTED y FLAGGED",
    path: ["reason"],
  });
export type ScanResult = z.infer<typeof ScanResultSchema>;

export const SyncResponseSchema = z.object({
  batchId: z.uuid(),
  results: z.array(ScanResultSchema),
});
export type SyncResponse = z.infer<typeof SyncResponseSchema>;
