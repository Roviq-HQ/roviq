-- ROV-334: what the provider reports about accounts and numbers, and a marketing-only opt-out.
CREATE TABLE "messaging_account_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"provider_account_id" text NOT NULL,
	"field" text NOT NULL,
	"kind" text NOT NULL,
	"event_key" text NOT NULL,
	"alert" text,
	"detail" jsonb DEFAULT '{}' NOT NULL,
	"occurred_at" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_messaging_account_events_alert" CHECK ("alert" IS NULL OR "alert" IN ('RESTRICTED', 'PLATFORM_RESTRICTED', 'RESTRICTION_ANNOUNCED', 'FLAGGED', 'SECURITY', 'QUALITY_LOW', 'LIMIT_LOWERED', 'LIFTED', 'WARNING'))
);
--> statement-breakpoint
ALTER TABLE "messaging_account_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP VIEW "messaging_senders_live";--> statement-breakpoint
ALTER TABLE "messaging_opt_outs" ADD COLUMN "scope" text DEFAULT 'ALL' NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_senders" ADD COLUMN "quality_rating" text;--> statement-breakpoint
ALTER TABLE "messaging_senders" ADD COLUMN "provider_daily_limit" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "messaging_account_events_event_key" ON "messaging_account_events" ("provider_account_id","event_key");--> statement-breakpoint
CREATE INDEX "messaging_account_events_account_received_idx" ON "messaging_account_events" ("provider_account_id","received_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messaging_account_events_alert_idx" ON "messaging_account_events" ("received_at" DESC NULLS LAST) WHERE alert IS NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_opt_outs" ADD CONSTRAINT "chk_messaging_opt_outs_scope" CHECK ("scope" IN ('ALL', 'MARKETING'));--> statement-breakpoint
ALTER TABLE "messaging_senders" ADD CONSTRAINT "chk_messaging_senders_provider_limit" CHECK ("provider_daily_limit" IS NULL OR "provider_daily_limit" > 0);--> statement-breakpoint
CREATE VIEW "messaging_senders_live" WITH (security_invoker = true) AS (select "id", "scope", "tenant_id", "channel", "provider", "provider_number_id", "provider_account_id", "display_number", "status", "daily_cap", "institute_daily_cap", "quality_rating", "provider_daily_limit", "messages_per_second", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "messaging_senders" where ("messaging_senders"."deleted_at" is null));--> statement-breakpoint
CREATE POLICY "messaging_account_events_app_select" ON "messaging_account_events" AS PERMISSIVE FOR SELECT TO "roviq_app" USING (provider_account_id IN (
        SELECT s.provider_account_id FROM messaging_senders s
         WHERE s.scope = 'institute'
           AND s.deleted_at IS NULL
           AND s.tenant_id = current_setting('app.current_tenant_id', true)::uuid
      ));--> statement-breakpoint
CREATE POLICY "messaging_account_events_reseller_none" ON "messaging_account_events" AS PERMISSIVE FOR SELECT TO "roviq_reseller" USING (false);--> statement-breakpoint
CREATE POLICY "messaging_account_events_admin_select" ON "messaging_account_events" AS PERMISSIVE FOR SELECT TO "roviq_admin" USING (true);--> statement-breakpoint
CREATE POLICY "messaging_account_events_admin_insert" ON "messaging_account_events" AS PERMISSIVE FOR INSERT TO "roviq_admin" WITH CHECK (true);