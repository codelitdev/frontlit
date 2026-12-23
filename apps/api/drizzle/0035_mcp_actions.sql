ALTER TABLE "channel_tools" ADD COLUMN "effect" text DEFAULT 'lookup' NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_tool_calls" ADD COLUMN "effect" text DEFAULT 'lookup' NOT NULL;