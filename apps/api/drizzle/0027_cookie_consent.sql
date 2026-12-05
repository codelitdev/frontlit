CREATE TABLE IF NOT EXISTS "cookie_consent_log" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"consent_id" text NOT NULL,
	"revision" integer NOT NULL,
	"categories" text[] NOT NULL,
	"action" text NOT NULL,
	"locale" text,
	"anonymized_ip" text,
	"user_agent" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cookie_consent_log_action_check" CHECK ("cookie_consent_log"."action" IN ('accept_all', 'reject_all', 'custom'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cookie_consent_revisions" (
	"id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"revision" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cookie_consent_revisions_team_revision_unique" UNIQUE("team_id","revision")
);
--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "code_snippets" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
-- Keep each site's code: a non-blank Head or Body field becomes a snippet in
-- that location, in the most restrictive category (marketing), as Wix
-- advises when a snippet's purpose is unknown. Head comes first.
UPDATE "team_settings" SET "code_snippets" = (
	SELECT COALESCE(jsonb_agg("snippet" ORDER BY "position"), '[]'::jsonb)
	FROM (
		SELECT 1 AS "position", jsonb_build_object(
			'id', 'snip_' || substr(md5(random()::text || clock_timestamp()::text || "team_settings"."id" || 'head'), 1, 24),
			'name', 'Head code',
			'code', "team_settings"."code_injection_head",
			'location', 'head',
			'category', 'marketing'
		) AS "snippet"
		WHERE "team_settings"."code_injection_head" ~ '\S'
		UNION ALL
		SELECT 2, jsonb_build_object(
			'id', 'snip_' || substr(md5(random()::text || clock_timestamp()::text || "team_settings"."id" || 'body'), 1, 24),
			'name', 'Body code',
			'code', "team_settings"."code_injection_body",
			'location', 'body',
			'category', 'marketing'
		)
		WHERE "team_settings"."code_injection_body" ~ '\S'
	) AS "converted"
);--> statement-breakpoint
ALTER TABLE "team_settings" DROP COLUMN IF EXISTS "code_injection_head";--> statement-breakpoint
ALTER TABLE "team_settings" DROP COLUMN IF EXISTS "code_injection_body";--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "cookie_consent_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "cookie_banner" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "cookie_banner_localized" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "team_settings" ADD COLUMN "cookie_consent_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cookie_consent_log" ADD CONSTRAINT "cookie_consent_log_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cookie_consent_log" ADD CONSTRAINT "cookie_consent_log_revision_fk" FOREIGN KEY ("team_id","revision") REFERENCES "public"."cookie_consent_revisions"("team_id","revision") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cookie_consent_revisions" ADD CONSTRAINT "cookie_consent_revisions_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cookie_consent_log_consent_idx" ON "cookie_consent_log" USING btree ("team_id","consent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cookie_consent_log_team_created_idx" ON "cookie_consent_log" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cookie_consent_log_created_at_idx" ON "cookie_consent_log" USING btree ("created_at");