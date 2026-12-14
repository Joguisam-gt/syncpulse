import { z } from "zod";
import { HlcSchema } from "./hlc.js";
import { ScanRecordSchema } from "./scan-record.js";

/** Máximo de escaneos por lote. */
export const MAX_SCANS_PER_BATCH = 500;

export const SyncBatchSchema = z
  .object({
    batchId: z.uuid(),
    deviceId: z.string().min(1).max(128),
    /** Hora del dispositivo al enviar, para medir desfase. */
    deviceTime: z.iso.datetime({ offset: true }),
    /** HLC actual del dispositivo al enviar. */
    hlc: HlcSchema,
    scans: z.array(ScanRecordSchema).min(1).max(MAX_SCANS_PER_BATCH),
  })
  .refine((b) => b.scans.every((s) => s.deviceId === b.deviceId), {
    error: "todos los escaneos deben tener el deviceId del lote",
    path: ["scans"],
  });
export type SyncBatch = z.infer<typeof SyncBatchSchema>;
