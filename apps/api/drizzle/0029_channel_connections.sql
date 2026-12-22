CREATE TABLE IF NOT EXISTS "channel_connections" (
	"id" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL,
	"team_id" text NOT NULL,
	"channel" text NOT NULL,
	"auto_reply" boolean DEFAULT false NOT NULL,
	"escalate_on_visitor_request" boolean DEFAULT true NOT NULL,
	"escalate_when_unsure" boolean DEFAULT true NOT NULL,
	"escalate_topics" text[] DEFAULT '{}'::text[] NOT NULL,
	"escalate_after_bot_turns" integer,
	"content_scope" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "channel_connections_connection_id_unique" UNIQUE("connection_id"),
	CONSTRAINT "connection_id_prefix_check" CHECK ("connection_id" LIKE 'chn\_%' ESCAPE '\')
);
--> statement-breakpoint
INSERT INTO "channel_connections" ("id", "connection_id", "team_id", "channel", "auto_reply", "escalate_on_visitor_request", "escalate_when_unsure", "escalate_topics", "escalate_after_bot_turns", "created_at", "updated_at")
SELECT "id", 'chn_' || substr(md5(random()::text || "id"), 1, 24), "team_id", CASE "channel" WHEN 'chatbot' THEN 'web' ELSE 'email' END, "auto_reply", "escalate_on_visitor_request", "escalate_when_unsure", "escalate_topics", "escalate_after_bot_turns", "created_at", "updated_at"
FROM "inbox_ai_settings";--> statement-breakpoint
DROP TABLE "inbox_ai_settings" CASCADE;--> statement-breakpoint
UPDATE "inbox_ai_runs" SET "channel" = CASE "channel" WHEN 'chatbot' THEN 'web' ELSE 'email' END;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "channel" text;--> statement-breakpoint
UPDATE "tickets" SET "channel" = CASE "source" WHEN 'chatbot' THEN 'web' ELSE 'email' END;--> statement-breakpoint
ALTER TABLE "tickets" ALTER COLUMN "channel" SET NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "channel_connections" ADD CONSTRAINT "channel_connections_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_connections_team_channel_idx" ON "channel_connections" USING btree ("team_id","channel");