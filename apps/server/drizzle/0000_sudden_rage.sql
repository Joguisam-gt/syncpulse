CREATE TYPE "public"."conflict_kind" AS ENUM('duplicate_gate', 'revoked_late', 'out_of_order', 'over_capacity');--> statement-breakpoint
CREATE TYPE "public"."conflict_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."event_policy" AS ENUM('single_entry', 'entry_exit', 'checkpoints', 'capacity');--> statement-breakpoint
CREATE TYPE "public"."scan_status" AS ENUM('ACCEPTED', 'REPLAY', 'DUPLICATE_LOST', 'REJECTED', 'FLAGGED');--> statement-breakpoint
CREATE SEQUENCE "public"."tickets_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "checkins" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "checkins_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"event_id" text NOT NULL,
	"ticket_id" text NOT NULL,
	"gate_id" text NOT NULL,
	"scan_id" uuid NOT NULL,
	"slot" text DEFAULT 'entry' NOT NULL,
	"hlc" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "checkins_scan_id_unique" UNIQUE("scan_id"),
	CONSTRAINT "checkins_event_ticket_slot_uq" UNIQUE("event_id","ticket_id","slot")
);
--> statement-breakpoint
CREATE TABLE "conflicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" text NOT NULL,
	"ticket_id" text NOT NULL,
	"kind" "conflict_kind" NOT NULL,
	"scan_ids" uuid[] NOT NULL,
	"status" "conflict_status" DEFAULT 'open' NOT NULL,
	"resolution" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"gate_id" text,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devices_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"policy" "event_policy" DEFAULT 'single_entry' NOT NULL,
	"capacity" integer,
	"public_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gates" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"name" text NOT NULL,
	"zone" text,
	"checkpoint_order" integer,
	"capacity" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"batch_id" uuid PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scans" (
	"scan_id" uuid PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"device_id" text NOT NULL,
	"gate_id" text NOT NULL,
	"ticket_id" text NOT NULL,
	"scanned_at" timestamp with time zone NOT NULL,
	"hlc" text NOT NULL,
	"status" "scan_status" NOT NULL,
	"reason" text,
	"batch_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"zona" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"updated_seq" bigint DEFAULT nextval('tickets_seq') NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_gate_id_gates_id_fk" FOREIGN KEY ("gate_id") REFERENCES "public"."gates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checkins" ADD CONSTRAINT "checkins_scan_id_scans_scan_id_fk" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("scan_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conflicts" ADD CONSTRAINT "conflicts_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_gate_id_gates_id_fk" FOREIGN KEY ("gate_id") REFERENCES "public"."gates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gates" ADD CONSTRAINT "gates_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scans" ADD CONSTRAINT "scans_gate_id_gates_id_fk" FOREIGN KEY ("gate_id") REFERENCES "public"."gates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "checkins_gate_idx" ON "checkins" USING btree ("gate_id");--> statement-breakpoint
CREATE INDEX "conflicts_event_status_idx" ON "conflicts" USING btree ("event_id","status");--> statement-breakpoint
CREATE INDEX "devices_event_idx" ON "devices" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "gates_event_idx" ON "gates" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "idempotency_device_idx" ON "idempotency_keys" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "scans_ticket_hlc_idx" ON "scans" USING btree ("event_id","ticket_id","hlc");--> statement-breakpoint
CREATE INDEX "scans_device_idx" ON "scans" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "scans_batch_idx" ON "scans" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "tickets_event_seq_idx" ON "tickets" USING btree ("event_id","updated_seq");