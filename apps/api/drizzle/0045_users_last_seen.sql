ALTER TABLE "users" ADD COLUMN "last_seen_at" timestamp with time zone;--> statement-breakpoint
UPDATE "users" u SET "last_seen_at" = GREATEST(u."last_login_at", (SELECT max(rt."created_at") FROM "refresh_tokens" rt WHERE rt."user_id" = u."id"));
