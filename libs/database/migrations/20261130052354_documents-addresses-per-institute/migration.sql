DROP VIEW "user_document_files_live";--> statement-breakpoint
ALTER TABLE "user_document_files" DROP CONSTRAINT "user_document_files_document_id_user_documents_id_fkey";--> statement-breakpoint
ALTER TABLE "user_document_files" DROP CONSTRAINT "user_document_files_file_id_files_id_fkey";--> statement-breakpoint
ALTER TABLE "user_document_files" DROP CONSTRAINT "user_document_files_user_id_users_id_fkey";--> statement-breakpoint
DROP INDEX "user_document_files_user_id_idx";--> statement-breakpoint
DROP INDEX "idx_user_documents_user_type";--> statement-breakpoint
ALTER TABLE "user_document_files" DROP COLUMN "user_id";--> statement-breakpoint
ALTER TABLE "user_addresses" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "user_document_files" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "user_documents" ALTER COLUMN "tenant_id" SET NOT NULL;--> statement-breakpoint
DROP INDEX "uq_address_user_type";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_address_user_type" ON "user_addresses" ("tenant_id","user_id","type") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "user_document_files_tenant_id_idx" ON "user_document_files" ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_documents_id_tenant_key" ON "user_documents" ("id","tenant_id");--> statement-breakpoint
CREATE INDEX "idx_user_documents_tenant_user_type" ON "user_documents" ("tenant_id","user_id","type");--> statement-breakpoint
CREATE INDEX "idx_user_documents_user_id" ON "user_documents" ("user_id");--> statement-breakpoint
ALTER TABLE "user_addresses" ADD CONSTRAINT "user_addresses_tenant_id_institutes_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "institutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "user_document_files" ADD CONSTRAINT "user_document_files_file_id_tenant_or_none_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "user_document_files" ADD CONSTRAINT "user_document_files_document_id_tenant_fkey" FOREIGN KEY ("document_id","tenant_id") REFERENCES "user_documents"("id","tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "user_document_files" ADD CONSTRAINT "user_document_files_tenant_id_institutes_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "institutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "user_documents" ADD CONSTRAINT "user_documents_tenant_id_institutes_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "institutes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;--> statement-breakpoint
CREATE VIEW "user_document_files_live" WITH (security_invoker = true) AS (select "id", "document_id", "file_id", "position", "tenant_id", "created_at", "updated_at", "created_by", "updated_by", "deleted_at", "deleted_by", "version" from "user_document_files" where ("user_document_files"."deleted_at" is null));--> statement-breakpoint
CREATE POLICY "user_addresses_app_insert" ON "user_addresses" AS PERMISSIVE FOR INSERT TO "roviq_app" WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_addresses_app_update" ON "user_addresses" AS PERMISSIVE FOR UPDATE TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid) WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_addresses_app_delete" ON "user_addresses" AS PERMISSIVE FOR DELETE TO "roviq_app" USING (false);--> statement-breakpoint
CREATE POLICY "user_document_files_app_insert" ON "user_document_files" AS PERMISSIVE FOR INSERT TO "roviq_app" WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_document_files_app_update" ON "user_document_files" AS PERMISSIVE FOR UPDATE TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid) WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_document_files_app_delete" ON "user_document_files" AS PERMISSIVE FOR DELETE TO "roviq_app" USING (false);--> statement-breakpoint
CREATE POLICY "user_documents_app_insert" ON "user_documents" AS PERMISSIVE FOR INSERT TO "roviq_app" WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_documents_app_update" ON "user_documents" AS PERMISSIVE FOR UPDATE TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid) WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
CREATE POLICY "user_documents_app_delete" ON "user_documents" AS PERMISSIVE FOR DELETE TO "roviq_app" USING (false);--> statement-breakpoint
ALTER POLICY "user_addresses_app_select" ON "user_addresses" TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
ALTER POLICY "user_addresses_reseller_read" ON "user_addresses" TO "roviq_reseller" USING (tenant_id IN (
      SELECT id FROM institutes
      WHERE reseller_id = current_setting('app.current_reseller_id', true)::uuid
    ));--> statement-breakpoint
ALTER POLICY "user_document_files_app_select" ON "user_document_files" TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
ALTER POLICY "user_document_files_reseller_read" ON "user_document_files" TO "roviq_reseller" USING (tenant_id IN (
      SELECT id FROM institutes
      WHERE reseller_id = current_setting('app.current_reseller_id', true)::uuid
    ));--> statement-breakpoint
ALTER POLICY "user_documents_app_select" ON "user_documents" TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid);--> statement-breakpoint
ALTER POLICY "user_documents_reseller_read" ON "user_documents" TO "roviq_reseller" USING (tenant_id IN (
      SELECT id FROM institutes
      WHERE reseller_id = current_setting('app.current_reseller_id', true)::uuid
    ));