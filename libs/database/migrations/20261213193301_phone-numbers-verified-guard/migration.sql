-- A verified number opens sign-in by code, so only the platform role marks one verified: the
-- gateway does it after the person typed back the code sent to that number. The person role keeps
-- its update of number and is_verified, but can only lower the flag. A changed number is unverified,
-- whoever changes it.
CREATE FUNCTION public.phone_numbers_guard_verified() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.number IS DISTINCT FROM OLD.number OR NEW.country_code IS DISTINCT FROM OLD.country_code) THEN
    NEW.is_verified := false;
  END IF;
  IF NEW.is_verified
     AND (TG_OP = 'INSERT' OR NOT OLD.is_verified)
     AND NOT public.is_platform_db_role() THEN
    RAISE EXCEPTION 'only the platform role marks a phone number verified'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER phone_numbers_guard_verified BEFORE INSERT OR UPDATE ON public.phone_numbers
  FOR EACH ROW EXECUTE FUNCTION public.phone_numbers_guard_verified();
