ALTER TABLE "consent_records" ALTER COLUMN "privacy_notice_id" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_privacy_notice_active" ON "privacy_notices" ("tenant_id","language") WHERE "is_active" AND "deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "privacy_notices" ADD CONSTRAINT "chk_privacy_notice_published" CHECK (NOT "is_active" OR "published_at" IS NOT NULL);