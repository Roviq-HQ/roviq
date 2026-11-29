-- Grievances: what each role may do, and the rules that hold for every role.
ALTER TABLE "grievances" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The institute role raises a grievance and answers it. What was raised stays as it was
-- written: the role may change the status, the answer and the tracking columns only, so it
-- can neither edit the text nor remove the row (no DELETE, no delete columns). The reseller
-- and person roles hold nothing.
GRANT SELECT, INSERT ON "grievances" TO roviq_app;
--> statement-breakpoint
GRANT UPDATE (status, response, resolved_at, resolved_by_membership_id, version, updated_at, updated_by)
  ON "grievances" TO roviq_app;
--> statement-breakpoint
-- A view created by a migration starts with nothing for the institute and reseller roles.
GRANT SELECT ON "grievances_live" TO roviq_app;
--> statement-breakpoint
-- The view was rebuilt for the new column, which dropped its privileges: they return as they were.
GRANT SELECT, UPDATE ON "institute_configs_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "institute_configs_live" TO roviq_reseller;
--> statement-breakpoint
-- A grievance starts open and only moves forward: OPEN to IN_PROGRESS or RESOLVED, IN_PROGRESS
-- to RESOLVED. Once resolved, its status and its answer are final. The rule holds for every
-- role, the platform and the table owner included.
CREATE FUNCTION public.guard_grievance() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  problem text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'OPEN' THEN
      problem := 'a grievance starts as OPEN';
    END IF;
  ELSIF OLD.status = 'RESOLVED' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.response IS DISTINCT FROM OLD.response
       OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
       OR NEW.resolved_by_membership_id IS DISTINCT FROM OLD.resolved_by_membership_id THEN
      problem := 'a resolved grievance and its answer do not change';
    END IF;
  ELSIF OLD.status = 'IN_PROGRESS' AND NEW.status = 'OPEN' THEN
    problem := 'a grievance in progress does not go back to OPEN';
  END IF;
  IF problem IS NOT NULL THEN
    RAISE EXCEPTION '% on table "%" violates rule "%": %', lower(TG_OP), TG_TABLE_NAME, TG_NAME, problem
      USING ERRCODE = 'check_violation',
            TABLE = TG_TABLE_NAME,
            COLUMN = 'status',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
-- Trigger functions are run by triggers only.
REVOKE ALL ON FUNCTION public.guard_grievance() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER grievances_guard BEFORE INSERT OR UPDATE ON public.grievances
    FOR EACH ROW EXECUTE FUNCTION public.guard_grievance();
