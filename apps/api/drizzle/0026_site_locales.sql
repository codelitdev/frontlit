DROP INDEX IF EXISTS "pages_team_slug_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "site_release_pages_slug_idx";--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "translation_of" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "translated_from_revision_id" text;--> statement-breakpoint
ALTER TABLE "site_release_pages" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "default_locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "locales" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "draft_localized_widgets" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "pages" ADD CONSTRAINT "pages_translation_of_pages_id_fk" FOREIGN KEY ("translation_of") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pages_team_slug_idx" ON "pages" USING btree ("team_id",coalesce("locale", ''),"slug");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "site_release_pages_slug_idx" ON "site_release_pages" USING btree ("release_id",coalesce("locale", ''),"slug");--> statement-breakpoint
-- Docs languages become the site's languages (pages i18n PRD P1).
UPDATE "team_settings" AS t SET "default_locale" = d."default_locale", "locales" = d."locales" FROM "documentation_settings" AS d WHERE d."team_id" = t."team_id";--> statement-breakpoint
ALTER TABLE "documentation_settings" DROP COLUMN IF EXISTS "default_locale";--> statement-breakpoint
ALTER TABLE "documentation_settings" DROP COLUMN IF EXISTS "locales";