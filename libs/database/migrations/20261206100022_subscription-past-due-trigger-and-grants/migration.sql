-- A subscription records since when it has been PAST_DUE, on every write path (services,
-- webhooks, workflows): set when the status becomes PAST_DUE, cleared when it leaves it.
CREATE FUNCTION public.subscriptions_set_past_due_since() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.status = 'PAST_DUE' THEN
    IF NEW.past_due_since IS NULL THEN
      NEW.past_due_since := now();
    END IF;
  ELSE
    NEW.past_due_since := NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "subscriptions_set_past_due_since" BEFORE INSERT OR UPDATE OF status, past_due_since
ON "subscriptions" FOR EACH ROW EXECUTE FUNCTION public.subscriptions_set_past_due_since();
--> statement-breakpoint
-- The reseller role changes the columns its services write; the dates billing keeps for itself
-- (ended_at, grace_handled_at, grace_warned_at, past_due_since) are set by triggers and by
-- billing's own workflows. Subscriptions are never deleted.
REVOKE UPDATE, DELETE ON "subscriptions" FROM roviq_reseller;
--> statement-breakpoint
GRANT UPDATE (status, plan_id, cancelled_at, cancel_reason, paused_at, pause_reason, metadata, updated_at, updated_by) ON "subscriptions" TO roviq_reseller;
