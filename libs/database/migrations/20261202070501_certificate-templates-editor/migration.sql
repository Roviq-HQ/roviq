DROP VIEW "issued_certificates_live";--> statement-breakpoint
ALTER TABLE "issued_certificates" ADD COLUMN "approvals" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
DROP VIEW "certificate_templates_live";--> statement-breakpoint
ALTER TABLE "certificate_templates" ALTER COLUMN "name" SET DATA TYPE jsonb USING jsonb_build_object('en', "name");--> statement-breakpoint
UPDATE "certificate_templates" SET "approval_chain" = '[]' WHERE "approval_chain" IS NULL;--> statement-breakpoint
ALTER TABLE "certificate_templates" ALTER COLUMN "approval_chain" SET NOT NULL;--> statement-breakpoint
CREATE VIEW "certificate_templates_live" WITH (security_invoker = true) AS (select "id", "type", "name", "template_content", "fields_schema", "approval_chain", "is_active", "board_type", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "certificate_templates" where ("certificate_templates"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "issued_certificates_live" WITH (security_invoker = true) AS (select "id", "template_id", "student_profile_id", "staff_profile_id", "serial_number", "status", "certificate_data", "approvals", "pdf_file_id", "issued_date", "issued_by", "purpose", "valid_until", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "issued_certificates" where ("issued_certificates"."deleted_at" is null));
