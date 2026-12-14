import { z } from "zod";

/** Política de acceso del evento (Ideas clave 6). */
export const EVENT_POLICIES = ["single_entry", "entry_exit", "checkpoints", "capacity"] as const;
export const EventPolicySchema = z.enum(EVENT_POLICIES);
export type EventPolicy = z.infer<typeof EventPolicySchema>;
