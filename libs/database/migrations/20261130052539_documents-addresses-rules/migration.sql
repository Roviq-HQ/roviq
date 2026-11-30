-- Documents and addresses: what each role may do, and the rules that hold for every role.
ALTER TABLE "user_documents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_document_files" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_addresses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The institute role records a document, describes, verifies or rejects it and removes it. It
-- cannot move a row to another person, type or institute (no UPDATE on those columns), cannot
-- move a page to another document or file, and cannot delete a row. Addresses have no form: the
-- institute role only reads them. The reseller and person roles hold nothing on the tables.
GRANT INSERT ON "user_documents" TO roviq_app;
--> statement-breakpoint
GRANT UPDATE (description, reference_number, is_verified, verified_at, verified_by,
    rejection_reason, expiry_date, deleted_at, deleted_by, version, updated_at, updated_by)
  ON "user_documents" TO roviq_app;
--> statement-breakpoint
GRANT INSERT ON "user_document_files" TO roviq_app;
--> statement-breakpoint
GRANT UPDATE (deleted_at, deleted_by, version, updated_at, updated_by)
  ON "user_document_files" TO roviq_app;
--> statement-breakpoint
-- The views were rebuilt for the new column, which dropped their privileges. The institute role
-- gets its read back; the reseller role held one on the views only and nothing on the tables,
-- and is left with neither.
GRANT SELECT ON "user_documents_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "user_document_files_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "user_addresses_live" TO roviq_app;
--> statement-breakpoint
CREATE TRIGGER "user_document_files_file_id_tenant_or_none" AFTER INSERT OR UPDATE ON "user_document_files" FOR EACH ROW EXECUTE FUNCTION check_same_tenant_or_none('file_id', 'files');
--> statement-breakpoint
-- A row is recorded only for a person of the same institute. A foreign key cannot say this (the
-- person's account belongs to no institute), so a trigger does, for every role.
CREATE FUNCTION public.guard_tenant_person() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = NEW.user_id AND m.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'insert on table "%" violates rule "%": the person is not a member of the institute', TG_TABLE_NAME, TG_NAME
      USING ERRCODE = 'foreign_key_violation',
            TABLE = TG_TABLE_NAME,
            COLUMN = 'user_id',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Trigger functions are run by triggers only.
REVOKE ALL ON FUNCTION public.guard_tenant_person() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER user_documents_person_guard BEFORE INSERT ON public.user_documents
    FOR EACH ROW EXECUTE FUNCTION public.guard_tenant_person();
--> statement-breakpoint
CREATE TRIGGER user_addresses_person_guard BEFORE INSERT ON public.user_addresses
    FOR EACH ROW EXECUTE FUNCTION public.guard_tenant_person();
