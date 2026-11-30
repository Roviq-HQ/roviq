DROP VIEW "user_addresses_live";--> statement-breakpoint
DROP VIEW "user_document_files_live";--> statement-breakpoint
DROP VIEW "user_documents_live";--> statement-breakpoint
ALTER TABLE "user_addresses" ADD COLUMN "tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "user_document_files" ADD COLUMN "tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "user_documents" ADD COLUMN "tenant_id" uuid;--> statement-breakpoint
CREATE VIEW "user_addresses_live" WITH (security_invoker = true) AS (select "id", "user_id", "type", "line1", "line2", "line3", "city", "district", "state", "country", "postal_code", "coordinates", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "user_addresses" where ("user_addresses"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "user_document_files_live" WITH (security_invoker = true) AS (select "id", "document_id", "file_id", "user_id", "position", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "user_document_files" where ("user_document_files"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "user_documents_live" WITH (security_invoker = true) AS (select "id", "user_id", "type", "description", "reference_number", "is_verified", "verified_at", "verified_by", "rejection_reason", "expiry_date", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "user_documents" where ("user_documents"."deleted_at" is null));