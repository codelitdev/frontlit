ALTER TABLE "mcp_tool_calls" ADD COLUMN "trigger_message_id" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "mcp_tool_calls" ADD CONSTRAINT "mcp_tool_calls_trigger_message_id_ticket_messages_id_fk" FOREIGN KEY ("trigger_message_id") REFERENCES "public"."ticket_messages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mcp_tool_calls_trigger_idx" ON "mcp_tool_calls" USING btree ("trigger_message_id","channel_tool_id");