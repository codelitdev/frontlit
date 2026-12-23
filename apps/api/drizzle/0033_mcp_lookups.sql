CREATE TABLE IF NOT EXISTS "channel_tools" (
	"id" text PRIMARY KEY NOT NULL,
	"tool_id" text NOT NULL,
	"channel_connection_id" text NOT NULL,
	"mcp_connection_id" text NOT NULL,
	"tool_name" text NOT NULL,
	"data_scope" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "channel_tools_tool_id_unique" UNIQUE("tool_id"),
	CONSTRAINT "tool_id_prefix_check" CHECK ("tool_id" LIKE 'ctl\_%' ESCAPE '\')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mcp_tool_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"call_id" text NOT NULL,
	"ticket_id" text NOT NULL,
	"channel_tool_id" text,
	"server" text NOT NULL,
	"tool" text NOT NULL,
	"status" text NOT NULL,
	"args" jsonb NOT NULL,
	"result" text,
	"error" text,
	"decided_by_account_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_tool_calls_call_id_unique" UNIQUE("call_id"),
	CONSTRAINT "call_id_prefix_check" CHECK ("call_id" LIKE 'mtc\_%' ESCAPE '\')
);
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "requester_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "channel_tools" ADD CONSTRAINT "channel_tools_channel_connection_id_channel_connections_id_fk" FOREIGN KEY ("channel_connection_id") REFERENCES "public"."channel_connections"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "channel_tools" ADD CONSTRAINT "channel_tools_mcp_connection_id_mcp_connections_id_fk" FOREIGN KEY ("mcp_connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_tool_calls" ADD CONSTRAINT "mcp_tool_calls_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_tool_calls" ADD CONSTRAINT "mcp_tool_calls_channel_tool_id_channel_tools_id_fk" FOREIGN KEY ("channel_tool_id") REFERENCES "public"."channel_tools"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_tool_calls" ADD CONSTRAINT "mcp_tool_calls_decided_by_account_id_accounts_id_fk" FOREIGN KEY ("decided_by_account_id") REFERENCES "public"."accounts"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "channel_tools_tool_idx" ON "channel_tools" USING btree ("channel_connection_id","mcp_connection_id","tool_name");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_tool_calls_ticket_idx" ON "mcp_tool_calls" USING btree ("ticket_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mcp_tool_calls_created_idx" ON "mcp_tool_calls" USING btree ("created_at");