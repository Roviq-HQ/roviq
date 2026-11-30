-- Documents and addresses become rows of the institute that recorded them. A row stored before
-- this names only its person, so it gets that person's institute when all of their memberships,
-- ended ones included, name exactly one. A document of a person of several institutes gets the one
-- institute their student profiles name, removed ones included: only a student has documents.
-- The next migration makes the columns NOT NULL.

-- The statements below must see every institute's rows. A role that row security filters
-- would change nothing and report success, so it is refused before anything is written.
DO $$
DECLARE
  item text;
BEGIN
  FOREACH item IN ARRAY ARRAY['memberships', 'student_profiles', 'user_documents', 'user_document_files',
                              'user_addresses', 'files', 'user_profiles', 'resellers',
                              'institute_group_branding']
  LOOP
    IF row_security_active(item) THEN
      RAISE EXCEPTION 'row security filters role "%" on %; run the migrations as a superuser or a role with BYPASSRLS', current_user, item;
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
UPDATE user_documents d
   SET tenant_id = m.tenant_id
  FROM (SELECT user_id, (array_agg(tenant_id))[1] AS tenant_id
          FROM memberships
         GROUP BY user_id
        HAVING count(DISTINCT tenant_id) = 1) m
 WHERE d.tenant_id IS NULL AND m.user_id = d.user_id;
--> statement-breakpoint
UPDATE user_documents d
   SET tenant_id = s.tenant_id
  FROM (SELECT user_id, (array_agg(tenant_id))[1] AS tenant_id
          FROM student_profiles
         GROUP BY user_id
        HAVING count(DISTINCT tenant_id) = 1) s
 WHERE d.tenant_id IS NULL AND s.user_id = d.user_id
   AND EXISTS (SELECT 1 FROM memberships m
                WHERE m.user_id = s.user_id AND m.tenant_id = s.tenant_id);
--> statement-breakpoint
UPDATE user_addresses a
   SET tenant_id = m.tenant_id
  FROM (SELECT user_id, (array_agg(tenant_id))[1] AS tenant_id
          FROM memberships
         GROUP BY user_id
        HAVING count(DISTINCT tenant_id) = 1) m
 WHERE a.tenant_id IS NULL AND m.user_id = a.user_id;
--> statement-breakpoint
UPDATE user_document_files p
   SET tenant_id = d.tenant_id
  FROM user_documents d
 WHERE p.tenant_id IS NULL AND d.id = p.document_id;
--> statement-breakpoint
-- Nothing is guessed: a row whose institute does not follow from the memberships stops here.
DO $$
DECLARE
  documents bigint;
  pages bigint;
  addresses bigint;
BEGIN
  SELECT count(*) INTO documents FROM user_documents WHERE tenant_id IS NULL;
  SELECT count(*) INTO pages FROM user_document_files WHERE tenant_id IS NULL;
  SELECT count(*) INTO addresses FROM user_addresses WHERE tenant_id IS NULL;
  IF documents + pages + addresses > 0 THEN
    RAISE EXCEPTION 'rows whose institute does not follow from their person: user_documents %, user_document_files %, user_addresses %', documents, pages, addresses
      USING HINT = 'Remove these rows, then run the migrations again. docs/deployment.md has the query that lists them.';
  END IF;
END
$$;
--> statement-breakpoint
-- The scans follow their document. A file that a record of no institute also uses (an account's
-- own photo, a reseller's or a group's logo) stays with that record.
UPDATE files f
   SET tenant_id = p.tenant_id
  FROM user_document_files p
 WHERE p.file_id = f.id
   AND f.tenant_id IS NULL
   AND f.reseller_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM user_profiles u WHERE u.profile_image_file_id = f.id)
   AND NOT EXISTS (SELECT 1 FROM resellers r WHERE f.id IN (r.logo_file_id, r.favicon_file_id))
   AND NOT EXISTS (SELECT 1 FROM institute_group_branding g
                    WHERE f.id IN (g.logo_file_id, g.favicon_file_id));
--> statement-breakpoint
-- A scan may belong to its page's institute or to none, never to another one.
DO $$
DECLARE
  broken bigint;
BEGIN
  SELECT count(*) INTO broken
    FROM user_document_files p JOIN files f ON f.id = p.file_id
   WHERE f.reseller_id IS NOT NULL
      OR (f.tenant_id IS NOT NULL AND f.tenant_id <> p.tenant_id);
  IF broken > 0 THEN
    RAISE EXCEPTION 'user_document_files names a file of another owner: % row(s)', broken
      USING HINT = 'Remove these rows, then run the migrations again. docs/deployment.md has the query that lists them.';
  END IF;
END
$$;
--> statement-breakpoint
-- The pages' policies name the column the next migration drops, so they change here first.
ALTER POLICY "user_document_files_app_select" ON "user_document_files" TO "roviq_app" USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
--> statement-breakpoint
ALTER POLICY "user_document_files_reseller_read" ON "user_document_files" TO "roviq_reseller" USING (tenant_id IN (
      SELECT id FROM institutes
      WHERE reseller_id = current_setting('app.current_reseller_id', true)::uuid
    ));
