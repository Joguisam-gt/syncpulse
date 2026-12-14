import { z } from "zod";

export const ManifestTicketSchema = z.object({
  ticketId: z.string().min(1).max(128),
  zona: z.string().min(1).max(64),
  status: z.enum(["valid", "revoked"]),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type ManifestTicket = z.infer<typeof ManifestTicketSchema>;

/** Manifiesto incremental; los cursores son strings opacos para el cliente. */
export const ManifestSchema = z.object({
  eventId: z.string().min(1).max(128),
  cursor: z.string().max(256),
  nextCursor: z.string().min(1).max(256),
  tickets: z.array(ManifestTicketSchema),
});
export type Manifest = z.infer<typeof ManifestSchema>;
