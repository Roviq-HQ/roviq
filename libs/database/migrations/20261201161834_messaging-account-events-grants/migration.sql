-- ROV-334: the events of a provider account are written once and never changed, by the platform
-- role only; an institute reads the rows of its own sender's account, a reseller none.
ALTER TABLE "messaging_account_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "messaging_account_events" FROM roviq_admin;
--> statement-breakpoint
GRANT SELECT ON "messaging_account_events" TO roviq_app;
--> statement-breakpoint
-- The senders' view was rebuilt for its new columns: give it back what it had.
GRANT SELECT ON "messaging_senders_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "messaging_senders_live" TO roviq_reseller;
