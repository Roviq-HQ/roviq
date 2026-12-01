-- ROV-199: an institute keeps why, when and by whom its request was rejected.
DROP VIEW "institutes_live";--> statement-breakpoint
ALTER TABLE "institutes" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "institutes" ADD COLUMN "rejected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "institutes" ADD COLUMN "rejected_by" uuid;--> statement-breakpoint
ALTER TABLE "institutes" ADD CONSTRAINT "institutes_rejected_by_users_id_fkey" FOREIGN KEY ("rejected_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "institutes" ADD CONSTRAINT "institutes_rejection_valid" CHECK (num_nulls("rejection_reason", "rejected_at", "rejected_by") IN (0, 3)
      AND ("rejection_reason" IS NULL
        OR ("status" = 'REJECTED' AND btrim("rejection_reason") <> ''
          AND length("rejection_reason") <= 500)));--> statement-breakpoint
CREATE VIEW "institutes_live" WITH (security_invoker = true) AS (select "id", "name", "slug", "code", "type", "structure_framework", "setup_status", "contact", "address", "first_admin_user_id", "timezone", "currency", "supported_locales", "default_locale", "settings", "is_demo", "require_impersonation_consent", "departments", "status", "rejection_reason", "rejected_at", "rejected_by", "reseller_id", "group_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "institutes" where ("institutes"."deleted_at" is null));