import { z } from "zod";
import { HlcSchema } from "./hlc.js";

const Id = z.string().min(1).max(128);

/** Escaneo solo-anexar generado por un dispositivo. */
export const ScanRecordSchema = z.object({
  scanId: z.uuidv7(),
  deviceId: Id,
  gateId: Id,
  ticketId: Id,
  /** QR escaneado (`SP1.…`): el servidor revalida la firma. */
  qr: z.string().min(1).max(1024),
  scannedAt: z.iso.datetime({ offset: true }),
  hlc: HlcSchema,
});
export type ScanRecord = z.infer<typeof ScanRecordSchema>;
