-- A stored privacy notice keeps its text: consent records point at it as the guardian saw it.
-- The institute role may retire a notice when a new version is published (is_active and the
-- tracking columns) and nothing else: not the text, version number, language or publish time,
-- and not the delete columns, so it cannot remove a notice either.
REVOKE UPDATE ON privacy_notices FROM roviq_app;
--> statement-breakpoint
GRANT UPDATE (is_active, version, updated_at, updated_by) ON privacy_notices TO roviq_app;
