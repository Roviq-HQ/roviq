-- A subscription belongs to the reseller of its institute. Row security on "subscriptions"
-- compares only "reseller_id" with the caller, and a foreign key does not apply row security,
-- so the rule is held here for every role that inserts one.
CREATE OR REPLACE FUNCTION public.subscriptions_institute_of_reseller() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  institute_reseller uuid;
BEGIN
  -- A rule that cannot see every institute would let anything through, so it refuses instead.
  IF row_security_active('public.institutes'::regclass) THEN
    RAISE EXCEPTION 'the owner of subscriptions_institute_of_reseller() must bypass row security on "institutes"'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  -- The lock a foreign key takes: the institute cannot change reseller before this transaction ends.
  SELECT i.reseller_id INTO institute_reseller
    FROM public.institutes i WHERE i.id = NEW.tenant_id FOR KEY SHARE;
  -- An institute that does not exist is reported by the foreign key.
  IF FOUND AND institute_reseller IS DISTINCT FROM NEW.reseller_id THEN
    RAISE EXCEPTION 'subscription names an institute of another reseller'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_institute_of_reseller';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.subscriptions_institute_of_reseller() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "subscriptions_institute_of_reseller" BEFORE INSERT ON "subscriptions"
  FOR EACH ROW EXECUTE FUNCTION public.subscriptions_institute_of_reseller();
