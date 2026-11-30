-- Identity numbers: what each role may do, and the rule that holds for every role.
ALTER TABLE "user_identifiers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The institute role records a number and may replace, verify or remove it. It cannot move a
-- row to another person, type or institute (no UPDATE on those columns) and cannot delete one.
-- The reseller and person roles hold nothing on the table.
GRANT INSERT ON "user_identifiers" TO roviq_app;
--> statement-breakpoint
GRANT UPDATE (value_encrypted, value_hash, value_plain, value_masked, issuing_authority, valid_from,
    valid_to, is_verified, verified_at, verified_by, deleted_at, deleted_by, version, updated_at,
    updated_by)
  ON "user_identifiers" TO roviq_app;
--> statement-breakpoint
-- The view was rebuilt for the new column, which dropped its privileges. The institute role gets
-- its read back; the reseller role held one on the view only and nothing on the table, and is
-- left with neither.
GRANT SELECT ON "user_identifiers_live" TO roviq_app;
--> statement-breakpoint
-- A number is recorded only for a person of the same institute. A foreign key cannot say this
-- (the person's account belongs to no institute), so a trigger does, for every role.
CREATE FUNCTION public.guard_user_identifier_person() RETURNS trigger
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
REVOKE ALL ON FUNCTION public.guard_user_identifier_person() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER user_identifiers_person_guard BEFORE INSERT ON public.user_identifiers
    FOR EACH ROW EXECUTE FUNCTION public.guard_user_identifier_person();
