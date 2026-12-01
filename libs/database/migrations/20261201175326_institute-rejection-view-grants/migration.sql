-- ROV-199: the institutes' view was rebuilt for its new columns: give it back what it had.
GRANT SELECT, UPDATE ON "institutes_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "institutes_live" TO roviq_reseller;
