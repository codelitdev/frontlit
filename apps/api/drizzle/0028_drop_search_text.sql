DROP INDEX IF EXISTS "search_chunks_text_idx";--> statement-breakpoint
ALTER TABLE "search_chunks" DROP COLUMN IF EXISTS "search_text";