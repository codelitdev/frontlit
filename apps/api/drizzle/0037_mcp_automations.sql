CREATE TABLE IF NOT EXISTS "mcp_automation_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"mcp_connection_id" text NOT NULL,
	"automation_id" text,
	"ticket_id" text,
	"event" text NOT NULL,
	"tool_name" text NOT NULL,
	"args" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp DEFAULT now() NOT NULL,
	"result" text,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_automation_runs_run_id_unique" UNIQUE("run_id"),
	CONSTRAINT "run_id_prefix_check" CHECK ("run_id" LIKE 'mrn\_%' ESCAPE '\')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_automations" (
	"id" text PRIMARY KEY NOT NULL,
	"automation_id" text NOT NULL,
	"mcp_connection_id" text NOT NULL,
	"event" text NOT NULL,
	"tool_name" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_automations_automation_id_unique" UNIQUE("automation_id"),
	CONSTRAINT "automation_id_prefix_check" CHECK ("automation_id" LIKE 'mau\_%' ESCAPE '\')
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_automation_runs" ADD CONSTRAINT "mcp_automation_runs_mcp_connection_id_mcp_connections_id_fk" FOREIGN KEY ("mcp_connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_automation_runs" ADD CONSTRAINT "mcp_automation_runs_automation_id_mcp_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."mcp_automations"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_automation_runs" ADD CONSTRAINT "mcp_automation_runs_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_automations" ADD CONSTRAINT "mcp_automations_mcp_connection_id_mcp_connections_id_fk" FOREIGN KEY ("mcp_connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_automation_runs_poll_idx" ON "mcp_automation_runs" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_automation_runs_connection_idx" ON "mcp_automation_runs" USING btree ("mcp_connection_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mcp_automations_tool_idx" ON "mcp_automations" USING btree ("mcp_connection_id","event","tool_name");