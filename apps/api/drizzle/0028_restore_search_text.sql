-- 0028_drop_search_text briefly dropped this column on QA. Put it back
-- where it is missing; a no-op everywhere else.
ALTER TABLE "search_chunks" ADD COLUMN IF NOT EXISTS "search_text" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce(title, '') || ' ' || coalesce(heading, '')), 'A') || setweight(to_tsvector('english', content), 'B') || setweight(to_tsvector('english', context), 'C')) STORED;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "search_chunks_text_idx" ON "search_chunks" USING gin ("search_text");
