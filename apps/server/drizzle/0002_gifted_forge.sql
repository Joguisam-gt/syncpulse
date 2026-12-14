CREATE TYPE "public"."gate_direction" AS ENUM('in', 'out');--> statement-breakpoint
ALTER TABLE "checkins" ADD COLUMN "corrected_hlc" text;--> statement-breakpoint
UPDATE "checkins" SET "corrected_hlc" = "hlc";--> statement-breakpoint
ALTER TABLE "checkins" ALTER COLUMN "corrected_hlc" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "conflicts" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
UPDATE "conflicts" SET "dedupe_key" = "kind"::text || ':' || "ticket_id" || ':' || "id"::text;--> statement-breakpoint
ALTER TABLE "conflicts" ALTER COLUMN "dedupe_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "clock_offset_ms" integer;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "clock_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "duplicate_window_s" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "gates" ADD COLUMN "direction" "gate_direction";--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "clock_offset_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "scans" ADD COLUMN "corrected_hlc" text;--> statement-breakpoint
UPDATE "scans" SET "corrected_hlc" = "hlc";--> statement-breakpoint
ALTER TABLE "scans" ALTER COLUMN "corrected_hlc" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "conflicts" ADD CONSTRAINT "conflicts_dedupe_key_uq" UNIQUE("dedupe_key");