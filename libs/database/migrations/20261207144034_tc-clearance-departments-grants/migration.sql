-- The new column rebuilt the view, and a rebuilt view starts with no privilege: give back what
-- it had (privileges.manifest.txt).
GRANT SELECT, UPDATE ON "institute_configs_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "institute_configs_live" TO roviq_reseller;
