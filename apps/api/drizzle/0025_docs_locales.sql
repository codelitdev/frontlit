DROP INDEX IF EXISTS "documentation_memberships_route_idx";--> statement-breakpoint
ALTER TABLE "doc_sections" ADD COLUMN "labels" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "documentation_memberships" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "documentation_settings" ADD COLUMN "default_locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "documentation_settings" ADD COLUMN "locales" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "translation_of" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "translated_from_revision_id" text;--> statement-breakpoint
ALTER TABLE "search_chunks" ADD COLUMN "locale" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "documents_translation_idx" ON "documents" USING btree ("team_id","translation_of","locale") WHERE "documents"."translation_of" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "documentation_memberships_route_idx" ON "documentation_memberships" USING btree ("publication_id",coalesce("locale", ''),"route");