-- Reached levels of a sender's daily limit: platform role only, and append-only for it too.
-- The institute, reseller and person roles start with nothing and stay so.
ALTER TABLE "messaging_sender_usage_alerts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON "messaging_sender_usage_alerts" FROM roviq_admin;
