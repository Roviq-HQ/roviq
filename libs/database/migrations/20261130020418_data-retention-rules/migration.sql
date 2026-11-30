-- Retention periods: the privileges of the rebuilt views, and the moment a row was closed.
-- The three views were rebuilt for the new columns, which dropped their privileges: they
-- return as they were.
GRANT SELECT, UPDATE ON "institute_configs_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "institute_configs_live" TO roviq_reseller;
--> statement-breakpoint
GRANT SELECT, UPDATE ON "enquiries_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "enquiries_live" TO roviq_reseller;
--> statement-breakpoint
GRANT SELECT, UPDATE ON "admission_applications_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "admission_applications_live" TO roviq_reseller;
--> statement-breakpoint
-- Rows closed before this migration: the last change is the latest moment they can have been
-- closed, so a period counted from it never ends early.
UPDATE "enquiries" SET "closed_at" = "updated_at" WHERE "status" IN ('LOST', 'DROPPED');
--> statement-breakpoint
UPDATE "admission_applications" SET "closed_at" = "updated_at"
 WHERE "status" IN ('REJECTED', 'WITHDRAWN', 'EXPIRED');
--> statement-breakpoint
-- `closed_at` is the moment a row entered one of the statuses named by the trigger, and NULL in
-- every other status. The retention period of an institute counts from it, so no role sets it
-- freely: a row that enters a closed status is stamped now, a row that stays closed keeps its
-- stamp whatever the statement says, and a row that leaves loses it. Only a row inserted
-- already closed (an import of old records) may bring its own moment, never a future one.
CREATE FUNCTION public.stamp_closed_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT (NEW.status::text = ANY (TG_ARGV)) THEN
    NEW.closed_at := NULL;
  ELSIF TG_OP = 'UPDATE' AND OLD.status::text = ANY (TG_ARGV) THEN
    NEW.closed_at := COALESCE(OLD.closed_at, now());
  ELSIF TG_OP = 'INSERT' AND NEW.closed_at IS NOT NULL THEN
    NEW.closed_at := LEAST(NEW.closed_at, now());
  ELSE
    NEW.closed_at := now();
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Trigger functions are run by triggers only.
REVOKE ALL ON FUNCTION public.stamp_closed_at() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER enquiries_stamp_closed_at BEFORE INSERT OR UPDATE ON public.enquiries
    FOR EACH ROW EXECUTE FUNCTION public.stamp_closed_at('LOST', 'DROPPED');
--> statement-breakpoint
CREATE TRIGGER admission_applications_stamp_closed_at BEFORE INSERT OR UPDATE ON public.admission_applications
    FOR EACH ROW EXECUTE FUNCTION public.stamp_closed_at('REJECTED', 'WITHDRAWN', 'EXPIRED');
