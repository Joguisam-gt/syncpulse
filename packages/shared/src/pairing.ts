import { z } from "zod";

const Id = z.string().min(1).max(128);

/** Cuerpo de `POST /api/v1/devices/pair`. `pairingKey` es la clave de pareo del servidor. */
export const PairRequestSchema = z.strictObject({
  pairingKey: z.string().min(1).max(256),
  eventId: Id,
  gateId: Id.optional(),
  name: z.string().min(1).max(128),
});
export type PairRequest = z.infer<typeof PairRequestSchema>;

/** Respuesta del pareo. `token` solo se devuelve esta vez; el servidor guarda su SHA-256. */
export const PairResponseSchema = z.object({
  deviceId: Id,
  eventId: Id,
  gateId: Id.nullable(),
  token: z.string().min(43),
});
export type PairResponse = z.infer<typeof PairResponseSchema>;

/** Query de `GET /api/v1/events/:id/manifest`: cursor opaco (hoy, entero ≥ 0 como texto). */
export const ManifestQuerySchema = z.strictObject({
  since: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
});
export type ManifestQuery = z.infer<typeof ManifestQuerySchema>;
