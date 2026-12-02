-- ROV-369: the institutes' view was rebuilt for suspension_source: give it back what it had.
GRANT SELECT, UPDATE ON "institutes_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "institutes_live" TO roviq_reseller;
--> statement-breakpoint
-- A subscription that becomes CANCELLED or EXPIRED records when it ended, on every write path
-- (services, webhooks, workflows); a writer that knows a better time (a period end) sets it.
CREATE FUNCTION public.subscriptions_set_ended_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.status IN ('CANCELLED', 'EXPIRED') AND NEW.ended_at IS NULL THEN
    NEW.ended_at := now();
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "subscriptions_set_ended_at" BEFORE INSERT OR UPDATE OF status, ended_at
ON "subscriptions" FOR EACH ROW EXECUTE FUNCTION public.subscriptions_set_ended_at();
