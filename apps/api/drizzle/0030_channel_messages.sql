CREATE TABLE IF NOT EXISTS "channel_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"sequence" bigserial NOT NULL,
	"team_id" text NOT NULL,
	"ticket_id" text NOT NULL,
	"message_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"sent_parts" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"next_attempt_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "channel_outbox_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
DROP INDEX IF EXISTS "channel_connections_team_channel_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "inbox_ai_runs_poll_idx";--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "channel_connections" ADD COLUMN "config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_ai_runs" ADD COLUMN "run_after" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN "external_message_id" text;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN "external_author_id" text;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN "external_author_name" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "connection_id" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "audience" text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "external_conversation_id" text;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "external_url" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "channel_outbox" ADD CONSTRAINT "channel_outbox_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "channel_outbox" ADD CONSTRAINT "channel_outbox_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "channel_outbox" ADD CONSTRAINT "channel_outbox_message_id_ticket_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."ticket_messages"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_outbox_poll_idx" ON "channel_outbox" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "channel_outbox_ticket_idx" ON "channel_outbox" USING btree ("ticket_id","sequence");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tickets" ADD CONSTRAINT "tickets_connection_id_channel_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."channel_connections"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_connections_external_idx" ON "channel_connections" USING btree ("channel","external_id") WHERE "channel_connections"."status" <> 'disconnected';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ticket_messages_external_idx" ON "ticket_messages" USING btree ("ticket_id","external_message_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tickets_active_conversation_idx" ON "tickets" USING btree ("connection_id","external_conversation_id") WHERE "tickets"."status" <> 'closed';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_connections_team_channel_idx" ON "channel_connections" USING btree ("team_id","channel") WHERE "channel_connections"."channel" in ('web', 'email');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbox_ai_runs_poll_idx" ON "inbox_ai_runs" USING btree ("status","run_after");