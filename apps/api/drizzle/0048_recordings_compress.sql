ALTER TABLE "recordings" ADD COLUMN "compress_state" text;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "compress_blocking" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "compress_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "compress_lease_id" text;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "compress_heartbeat_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "original_size_bytes" bigint;--> statement-breakpoint
-- Уже сохранённые записи тоже пережимаются, но в фоне: остаются доступными, пока идёт пережатие.
UPDATE "recordings" SET "compress_state" = 'pending' WHERE "status" = 'ready' AND "storage_key" IS NOT NULL;
