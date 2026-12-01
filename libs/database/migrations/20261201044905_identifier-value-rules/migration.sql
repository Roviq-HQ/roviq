-- Identity numbers: which columns the institute role reads, and the person rule on a moved row.
-- The table-wide read goes first: a column list narrows nothing beside it.
REVOKE SELECT ON "user_identifiers" FROM roviq_app;
--> statement-breakpoint
-- Every column except value_encrypted, which the role writes only.
GRANT SELECT (id, user_id, type, key_version, value_hash, value_plain, value_masked,
    issuing_authority, valid_from, valid_to, is_verified, verified_at, verified_by, tenant_id,
    created_at, created_by, updated_at, updated_by, deleted_at, deleted_by, version)
  ON "user_identifiers" TO roviq_app;
--> statement-breakpoint
GRANT UPDATE (key_version) ON "user_identifiers" TO roviq_app;
--> statement-breakpoint
-- The view was rebuilt without value_encrypted, which dropped its privileges.
GRANT SELECT ON "user_identifiers_live" TO roviq_app;
--> statement-breakpoint
-- The same rule as before, worded for an update too.
CREATE OR REPLACE FUNCTION public.guard_tenant_person() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = NEW.user_id AND m.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'insert or update on table "%" violates rule "%": the person is not a member of the institute', TG_TABLE_NAME, TG_NAME
      USING ERRCODE = 'foreign_key_violation',
            TABLE = TG_TABLE_NAME,
            COLUMN = 'user_id',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- A row without an institute is left to the column's NOT NULL.
CREATE OR REPLACE TRIGGER user_identifiers_person_guard BEFORE INSERT OR UPDATE OF user_id, tenant_id ON public.user_identifiers
    FOR EACH ROW WHEN (NEW.tenant_id IS NOT NULL) EXECUTE FUNCTION public.guard_tenant_person();
--> statement-breakpoint
-- Documents and addresses: the same.
CREATE OR REPLACE TRIGGER user_documents_person_guard BEFORE INSERT OR UPDATE OF user_id, tenant_id ON public.user_documents
    FOR EACH ROW WHEN (NEW.tenant_id IS NOT NULL) EXECUTE FUNCTION public.guard_tenant_person();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER user_addresses_person_guard BEFORE INSERT OR UPDATE OF user_id, tenant_id ON public.user_addresses
    FOR EACH ROW WHEN (NEW.tenant_id IS NOT NULL) EXECUTE FUNCTION public.guard_tenant_person();
--> statement-breakpoint
DROP FUNCTION public.guard_user_identifier_person();
