ALTER TABLE "custom_domains" DROP CONSTRAINT "custom_domains_hostname_unique";--> statement-breakpoint
ALTER TABLE "redirect_domains" DROP CONSTRAINT "redirect_domains_hostname_unique";--> statement-breakpoint
DROP INDEX IF EXISTS "custom_domains_team_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "redirect_domains_team_idx";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "custom_domains_team_hostname_idx" ON "custom_domains" USING btree ("team_id","hostname");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "custom_domains_verified_hostname_idx" ON "custom_domains" USING btree ("hostname") WHERE "status" = 'verified';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "custom_domains_hostname_idx" ON "custom_domains" USING btree ("hostname");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "redirect_domains_team_hostname_idx" ON "redirect_domains" USING btree ("team_id","hostname");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "redirect_domains_verified_hostname_idx" ON "redirect_domains" USING btree ("hostname") WHERE "status" = 'verified';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "redirect_domains_hostname_idx" ON "redirect_domains" USING btree ("hostname");