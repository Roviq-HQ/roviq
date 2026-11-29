-- A retired privacy notice stays retired: publishing makes a new version, so an old text never
-- becomes the one guardians are shown again. The rule holds for every role, the platform and
-- the table owner included; nothing in the product or the migrations activates an old notice.
CREATE FUNCTION public.forbid_privacy_notice_reactivation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  RAISE EXCEPTION 'update on table "%" violates rule "%": a retired privacy notice cannot be made active again', TG_TABLE_NAME, TG_NAME
    USING ERRCODE = 'check_violation',
          HINT = 'Publish the text as a new version.',
          TABLE = TG_TABLE_NAME,
          COLUMN = 'is_active',
          CONSTRAINT = TG_NAME;
END
$$;
--> statement-breakpoint
-- Trigger functions are run by triggers only.
REVOKE ALL ON FUNCTION public.forbid_privacy_notice_reactivation() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER privacy_notices_no_reactivation BEFORE UPDATE ON public.privacy_notices
    FOR EACH ROW WHEN (NEW.is_active AND NOT OLD.is_active)
    EXECUTE FUNCTION public.forbid_privacy_notice_reactivation();
