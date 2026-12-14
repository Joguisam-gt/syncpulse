import { sql } from "drizzle-orm";
import {
  bigint,
  index,
  integer,
  jsonb,
  pgEnum,
  pgSequence,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  CONFLICT_KINDS,
  CONFLICT_STATUSES,
  GATE_DIRECTIONS,
  SCAN_STATUSES,
} from "@syncpulse/shared";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** Estados de escaneo: misma lista que `ScanStatusSchema` de shared. */
export const scanStatus = pgEnum("scan_status", SCAN_STATUSES);

/** Política de acceso del evento (Ideas clave 6). */
export const EVENT_POLICIES = ["single_entry", "entry_exit", "checkpoints", "capacity"] as const;
export const eventPolicy = pgEnum("event_policy", EVENT_POLICIES);

export const conflictKind = pgEnum("conflict_kind", CONFLICT_KINDS);
export const conflictStatus = pgEnum("conflict_status", CONFLICT_STATUSES);
/** Sentido de una puerta (política `entry_exit`); null = `in`. */
export const gateDirection = pgEnum("gate_direction", GATE_DIRECTIONS);

/**
 * Cursor del manifiesto: secuencia global que `tickets.updated_seq` consume en cada
 * INSERT/UPDATE (trigger `tickets_bump_seq`, ver migración personalizada). Es monótona,
 * a diferencia de un timestamp, así que `since=cursor` no pierde filas con el mismo instante.
 */
export const ticketsSeq = pgSequence("tickets_seq");

export const events = pgTable("events", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  policy: eventPolicy("policy").notNull().default("single_entry"),
  /** Aforo global (política `capacity`); null = sin límite. */
  capacity: integer("capacity"),
  /** Ventana (s) en la que dos puertas distintas con el mismo boleto se marcan `duplicate_gate`. */
  duplicateWindowS: integer("duplicate_window_s").notNull().default(120),
  /** Clave pública Ed25519 cruda en base64url (la privada nunca se guarda en BD). */
  publicKey: text("public_key").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const gates = pgTable(
  "gates",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    zone: text("zone"),
    /** Orden del checkpoint (política `checkpoints`); null si no aplica. */
    checkpointOrder: integer("checkpoint_order"),
    /** Aforo de la sala/zona de esta puerta; null = sin límite. */
    capacity: integer("capacity"),
    /** Sentido de la puerta (política `entry_exit`); null = entrada. */
    direction: gateDirection("direction"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("gates_event_idx").on(t.eventId)],
);

export const devices = pgTable(
  "devices",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    gateId: text("gate_id").references(() => gates.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** SHA-256 hex del token; el token en claro nunca se persiste. */
    tokenHash: text("token_hash").notNull().unique(),
    revokedAt: ts("revoked_at"),
    /** Último desfase medido (ms): hora del servidor − hora del dispositivo. */
    clockOffsetMs: integer("clock_offset_ms"),
    clockSyncedAt: ts("clock_synced_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("devices_event_idx").on(t.eventId)],
);

export const tickets = pgTable(
  "tickets",
  {
    /** `ticketId` del QR. */
    id: text("id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    zona: text("zona").notNull(),
    revokedAt: ts("revoked_at"),
    /** Cursor monótono del manifiesto. */
    updatedSeq: bigint("updated_seq", { mode: "bigint" })
      .notNull()
      .default(sql`nextval('tickets_seq')`),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("tickets_event_seq_idx").on(t.eventId, t.updatedSeq)],
);

/** Registro solo-anexar de todo escaneo recibido; `scan_id` PK = idempotencia por escaneo. */
export const scans = pgTable(
  "scans",
  {
    scanId: uuid("scan_id").primaryKey(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id),
    gateId: text("gate_id")
      .notNull()
      .references(() => gates.id),
    /** Sin FK: un QR con boleto desconocido también se registra (REJECTED). */
    ticketId: text("ticket_id").notNull(),
    scannedAt: ts("scanned_at").notNull(),
    hlc: text("hlc").notNull(),
    /** Desfase del dispositivo (ms) medido en el lote que trajo este escaneo. */
    clockOffsetMs: integer("clock_offset_ms").notNull().default(0),
    /** HLC con `wallMs` corregido por el desfase: clave de orden de los conflictos. */
    correctedHlc: text("corrected_hlc").notNull(),
    status: scanStatus("status").notNull(),
    reason: text("reason"),
    batchId: uuid("batch_id"),
    receivedAt: ts("received_at").notNull().defaultNow(),
  },
  (t) => [
    index("scans_ticket_hlc_idx").on(t.eventId, t.ticketId, t.hlc),
    index("scans_device_idx").on(t.deviceId),
    index("scans_batch_idx").on(t.batchId),
  ],
);

/**
 * Ingresos ganadores. `slot` es la clave de deduplicación según la política del evento:
 * `entry` (entrada única), `checkpoint:<orden>` (checkpoints) o `in:<n>` (entrada/salida).
 * UNIQUE(event_id, ticket_id, slot) impide dos ganadores para el mismo boleto y hueco.
 */
export const checkins = pgTable(
  "checkins",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id),
    ticketId: text("ticket_id")
      .notNull()
      .references(() => tickets.id),
    gateId: text("gate_id")
      .notNull()
      .references(() => gates.id),
    scanId: uuid("scan_id")
      .notNull()
      .unique()
      .references(() => scans.scanId),
    slot: text("slot").notNull().default("entry"),
    hlc: text("hlc").notNull(),
    correctedHlc: text("corrected_hlc").notNull(),
    checkedAt: ts("checked_at").notNull(),
  },
  (t) => [
    unique("checkins_event_ticket_slot_uq").on(t.eventId, t.ticketId, t.slot),
    index("checkins_gate_idx").on(t.gateId),
  ],
);

export const conflicts = pgTable(
  "conflicts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: text("event_id")
      .notNull()
      .references(() => events.id),
    ticketId: text("ticket_id").notNull(),
    kind: conflictKind("kind").notNull(),
    /** Escaneos implicados (sin FK por ser array; se validan en la app). */
    scanIds: uuid("scan_ids").array().notNull(),
    /** `<kind>:<ticketId>:<scanIds ordenados>`: hace idempotente el recálculo. */
    dedupeKey: text("dedupe_key").notNull(),
    status: conflictStatus("status").notNull().default("open"),
    resolution: jsonb("resolution"),
    createdAt: ts("created_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [
    index("conflicts_event_status_idx").on(t.eventId, t.status),
    unique("conflicts_dedupe_key_uq").on(t.dedupeKey),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    batchId: uuid("batch_id").primaryKey(),
    deviceId: text("device_id")
      .notNull()
      .references(() => devices.id),
    /** SHA-256 hex del cuerpo: misma clave con otro cuerpo = 422. */
    requestHash: text("request_hash").notNull(),
    response: jsonb("response").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("idempotency_device_idx").on(t.deviceId)],
);
