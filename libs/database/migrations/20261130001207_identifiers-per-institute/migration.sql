DROP VIEW "user_identifiers_live";--> statement-breakpoint
DROP INDEX "idx_identifiers_aadhaar_hash";--> statement-breakpoint
ALTER TABLE "user_identifiers" ADD COLUMN "tenant_id" uuid NOT NULL;--> statement-breakpoint
DROP INDEX "uq_identifier_user_type";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_identifier_user_type" ON "user_identifiers" ("tenant_id","user_id","type") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_identifier_tenant_hash" ON "user_identifiers" ("tenant_id","type","value_hash") WHERE "value_hash" IS NOT NULL AND "deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "user_identifiers" ADD CONSTRAINT "user_identifiers_tenant_id_institutes_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "institutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
CREATE VIEW "user_identifiers_live" WITH (security_invoker = true) AS (select "id", "user_id", "type", "value_encrypted", "value_hash", "value_plain", "value_masked", "issuing_authority", "valid_from", "valid_to", "is_verified", "verified_at", "verified_by", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "user_identifiers" where ("user_identifiers"."deleted_at" is null));--> statement-breakpoint
CREATE POLICY "user_identifiers_app_insert" ON "user_identifiers" AS PERMISSIVE FOR INSERT TO "roviq_app" WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_identifiers_app_update" ON "user_identifiers" AS PERMISSIVE FOR UPDATE TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid) WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_identifiers_app_delete" ON "user_identifiers" AS PERMISSIVE FOR DELETE TO "roviq_app" USING (false);--> statement-breakpoint
ALTER POLICY "user_identifiers_app_select" ON "user_identifiers" TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
ALTER POLICY "user_identifiers_reseller_read" ON "user_identifiers" TO "roviq_reseller" USING (tenant_id IN (
      SELECT id FROM institutes
      WHERE reseller_id = current_setting('app.current_reseller_id', true)::uuid
    ));