CREATE TABLE "feedback_prompts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"variant" text NOT NULL,
	"first_name" text NOT NULL,
	"students" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"shown_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"choice" text,
	"chips" jsonb,
	"comment" text
);
--> statement-breakpoint
ALTER TABLE "feedback_prompts" ADD CONSTRAINT "feedback_prompts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;