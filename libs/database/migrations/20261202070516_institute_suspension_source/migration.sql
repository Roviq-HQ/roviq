CREATE TYPE "InstituteSuspensionSource" AS ENUM('PLATFORM', 'RESELLER', 'BILLING');--> statement-breakpoint
DROP VIEW "institutes_live";--> statement-breakpoint
ALTER TABLE "institutes" ADD COLUMN "suspension_source" "InstituteSuspensionSource";--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "grace_handled_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "subscriptions_grace_pending_idx" ON "subscriptions" ("ended_at") WHERE "grace_handled_at" IS NULL AND "ended_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "institutes" ADD CONSTRAINT "institutes_suspension_source_valid" CHECK ("suspension_source" IS NULL OR "status" = 'SUSPENDED');--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_ended_valid" CHECK (("ended_at" IS NOT NULL) = ("status" IN ('CANCELLED', 'EXPIRED'))
      AND ("grace_handled_at" IS NULL OR "ended_at" IS NOT NULL));--> statement-breakpoint
CREATE VIEW "institutes_live" WITH (security_invoker = true) AS (select "id", "name", "slug", "code", "type", "structure_framework", "setup_status", "contact", "address", "first_admin_user_id", "timezone", "currency", "supported_locales", "default_locale", "settings", "is_demo", "require_impersonation_consent", "departments", "status", "suspension_source", "rejection_reason", "rejected_at", "rejected_by", "reseller_id", "group_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "institutes" where ("institutes"."deleted_at" is null));