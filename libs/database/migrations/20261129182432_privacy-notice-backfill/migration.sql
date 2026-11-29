-- Every consent record is about to name the privacy notice that was displayed. Records stored
-- before notices could be published get a placeholder notice of their institute: version 0,
-- English, never active. The next migration then makes the column NOT NULL and adds the two
-- rules on privacy_notices, so rows that would break those rules are brought in line here.

-- The statements below must see every institute's rows. A role that row security filters
-- would change nothing and report success, so it is refused before anything is written.
DO $$
BEGIN
  IF row_security_active('consent_records') OR row_security_active('privacy_notices') THEN
    RAISE EXCEPTION 'row security filters role "%" on consent_records or privacy_notices; run the migrations as a superuser or a role with BYPASSRLS', current_user;
  END IF;
END
$$;
--> statement-breakpoint
INSERT INTO privacy_notices
  (tenant_id, notice_version, language, content, is_active, created_by, updated_by)
SELECT DISTINCT c.tenant_id, 0, 'en', 'Recorded before privacy notices were introduced.', false,
       '00000000-0000-0000-0000-000000000000'::uuid, '00000000-0000-0000-0000-000000000000'::uuid
  FROM consent_records c
 WHERE c.privacy_notice_id IS NULL
ON CONFLICT (tenant_id, notice_version, language) WHERE deleted_at IS NULL DO NOTHING;
--> statement-breakpoint
UPDATE consent_records c
   SET privacy_notice_id = n.id
  FROM privacy_notices n
 WHERE c.privacy_notice_id IS NULL
   AND n.tenant_id = c.tenant_id
   AND n.notice_version = 0
   AND n.language = 'en'
   AND n.deleted_at IS NULL;
--> statement-breakpoint
-- An active notice has a publish time.
UPDATE privacy_notices SET published_at = created_at WHERE is_active AND published_at IS NULL;
--> statement-breakpoint
-- One active version per institute: every notice below the institute's highest active version
-- is retired, whatever its language, so the active notices all belong to one version.
UPDATE privacy_notices p
   SET is_active = false
 WHERE p.is_active
   AND p.deleted_at IS NULL
   AND p.notice_version < (
     SELECT max(n.notice_version) FROM privacy_notices n
      WHERE n.tenant_id = p.tenant_id
        AND n.is_active
        AND n.deleted_at IS NULL
   );
