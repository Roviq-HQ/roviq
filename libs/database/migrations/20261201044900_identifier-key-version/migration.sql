DROP VIEW "user_identifiers_live";--> statement-breakpoint
ALTER TABLE "user_identifiers" ADD COLUMN "key_version" smallint;--> statement-breakpoint
ALTER TABLE "user_identifiers" ADD CONSTRAINT "chk_identifier_key_version" CHECK (("key_version" IS NULL) = ("value_encrypted" IS NULL));--> statement-breakpoint
ALTER TABLE "user_identifiers" DROP CONSTRAINT "chk_identifier_value", ADD CONSTRAINT "chk_identifier_value" CHECK (CASE WHEN "deleted_at" IS NULL THEN (
        "value_encrypted" IS NOT NULL
        AND "value_hash" IS NOT NULL
        AND "value_masked" IS NOT NULL
      ) OR "value_plain" IS NOT NULL
      ELSE "value_encrypted" IS NULL
        AND "value_hash" IS NULL
        AND "value_masked" IS NULL
        AND "value_plain" IS NULL
      END);--> statement-breakpoint
ALTER TABLE "user_identifiers" DROP CONSTRAINT "chk_identifier_sensitive_encrypted", ADD CONSTRAINT "chk_identifier_sensitive_encrypted" CHECK ("deleted_at" IS NOT NULL OR "type" NOT IN ('AADHAAR', 'PAN') OR (
        "value_plain" IS NULL
        AND "value_encrypted" IS NOT NULL
        AND "value_hash" IS NOT NULL
        AND "value_masked" IS NOT NULL
      ));--> statement-breakpoint
CREATE VIEW "user_identifiers_live" WITH (security_invoker = true) AS (select "id", "user_id", "type", "key_version", "value_hash", "value_plain", "value_masked", "issuing_authority", "valid_from", "valid_to", "is_verified", "verified_at", "verified_by", "tenant_id", "created_at", "created_by", "updated_at", "updated_by", "deleted_at", "deleted_by", "version" from "user_identifiers" where ("user_identifiers"."deleted_at" is null));