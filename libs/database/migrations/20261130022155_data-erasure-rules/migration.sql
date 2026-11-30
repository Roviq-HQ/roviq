-- Data erasure requests: what each role may do, and the rules that hold for every role.
ALTER TABLE "data_erasure_requests" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The institute role records a request, decides it and runs it. What was asked stays as it was:
-- the role may change the columns of the decision and the run only, and cannot remove a request
-- (no DELETE, no delete columns). The reseller and person roles hold nothing.
GRANT SELECT, INSERT ON "data_erasure_requests" TO roviq_app;
--> statement-breakpoint
GRANT UPDATE (status, decided_by_membership_id, decided_at, rejection_reason, student_state,
    policy_version, erase_items, started_at, completed_at, report, pending_file_ids, failure_code,
    version, updated_at, updated_by)
  ON "data_erasure_requests" TO roviq_app;
--> statement-breakpoint
-- A view created by a migration starts with nothing for the institute and reseller roles.
GRANT SELECT ON "data_erasure_requests_live" TO roviq_app;
--> statement-breakpoint
-- The view was rebuilt for the new column, which dropped its privileges: they return as they were.
GRANT SELECT, UPDATE ON "institute_configs_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "institute_configs_live" TO roviq_reseller;
--> statement-breakpoint
-- A request starts as PENDING and only moves forward. What it erases is fixed at approval and
-- never changes; who asked, about whom and how never changes either. The rule holds for every
-- role, the platform and the table owner included.
CREATE FUNCTION public.guard_data_erasure_request() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
  problem text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN
      problem := 'a request starts as PENDING';
    END IF;
  ELSE
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status = 'PENDING' AND NEW.status IN ('APPROVED', 'REJECTED', 'WITHDRAWN'))
      OR (OLD.status = 'APPROVED' AND NEW.status = 'IN_PROGRESS')
      OR (OLD.status = 'IN_PROGRESS' AND NEW.status IN ('COMPLETED', 'FAILED'))
      OR (OLD.status = 'FAILED' AND NEW.status = 'IN_PROGRESS')
    ) THEN
      problem := 'a request only moves forward';
    ELSIF OLD.student_state IS NOT NULL AND (
      NEW.student_state IS DISTINCT FROM OLD.student_state
      OR NEW.policy_version IS DISTINCT FROM OLD.policy_version
      OR NEW.erase_items IS DISTINCT FROM OLD.erase_items
    ) THEN
      problem := 'what a request erases is fixed at approval';
    ELSIF OLD.decided_at IS NOT NULL AND (
      NEW.decided_at IS DISTINCT FROM OLD.decided_at
      OR NEW.decided_by_membership_id IS DISTINCT FROM OLD.decided_by_membership_id
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
    ) THEN
      problem := 'a decision does not change';
    ELSIF OLD.status = 'COMPLETED' AND (
      NEW.report IS DISTINCT FROM OLD.report
      OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
      OR NEW.pending_file_ids IS DISTINCT FROM OLD.pending_file_ids
    ) THEN
      problem := 'the result of a completed request does not change';
    ELSIF NEW.student_profile_id IS DISTINCT FROM OLD.student_profile_id
      OR NEW.requested_by_membership_id IS DISTINCT FROM OLD.requested_by_membership_id
      OR NEW.guardian_profile_id IS DISTINCT FROM OLD.guardian_profile_id
      OR NEW.channel IS DISTINCT FROM OLD.channel
      OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
      problem := 'who asked, and about whom, does not change';
    END IF;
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
REVOKE ALL ON FUNCTION public.guard_data_erasure_request() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER data_erasure_requests_guard BEFORE INSERT OR UPDATE ON public.data_erasure_requests
    FOR EACH ROW EXECUTE FUNCTION public.guard_data_erasure_request();
