-- ROV-370: both certificate views were rebuilt: give them back what they had.
GRANT SELECT, UPDATE ON "certificate_templates_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "certificate_templates_live" TO roviq_reseller;
--> statement-breakpoint
GRANT SELECT, UPDATE ON "issued_certificates_live" TO roviq_app;
--> statement-breakpoint
GRANT SELECT ON "issued_certificates_live" TO roviq_reseller;
