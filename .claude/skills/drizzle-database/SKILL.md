---

name: drizzle-database
description: Use when working with database schema, Drizzle ORM, migrations, RLS policies, tenant isolation queries, withTenant/withAdmin wrappers, soft-delete via *_live views, or any code in libs/database — covers Drizzle v1 beta conventions, column helpers, soft delete, status enums, and migration commands
---

# Database

PostgreSQL 18 with row-level security, Drizzle ORM **v1 release candidate** (`drizzle-orm@rc`, `drizzle-kit@rc`, pinned to one tagged version; the 1.0 line has no stable release). Stable v0.x APIs and examples do not apply; check the installed version's docs (Context7) before using an API you have not seen in this repo.

## Roles and wrappers

| Role             | Used for                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `roviq`          | Superuser. Migrations only (`DATABASE_URL_MIGRATE`)                                                                             |
| `roviq_pooler`   | The login role of the apps (`DATABASE_URL`). `NOINHERIT`: it can do nothing until a wrapper switches role                       |
| `roviq_app`      | Institute scope. RLS filters on `app.current_tenant_id`                                                                         |
| `roviq_reseller` | Reseller scope. RLS filters on `app.current_reseller_id`                                                                        |
| `roviq_admin`    | Platform scope. Policies are `USING (true)`: it sees every tenant                                                               |
| `roviq_user`     | A signed-in person's own account rows, in any scope. RLS filters on `app.current_user_id`; every privilege is an explicit grant |

No runtime role has `BYPASSRLS`. Every query runs inside one wrapper, which opens a transaction and does `SET LOCAL ROLE` plus the context variable:

```typescript
withTenant(db, ctx: InstituteContext, async (tx) => { … })
withReseller(db, ctx: ResellerContext, async (tx) => { … })
withAdmin(db, ctx: PlatformContext, async (tx) => { … })
withUser(db, user: SignedInUser, 'PERSON_ONLY', async (tx) => { … })
```

- The context is **branded**: the wrong context for a wrapper is a compile error. Resolvers narrow `req.user` with `assertTenantContext` / `assertResellerContext` / `assertPlatformContext` / `assertInstituteWithReseller` from `@roviq/auth-backend`.
- Code with no JWT (workflow activities, seeders, event consumers, integration fixtures) builds one with `mkInstituteCtx(tenantId, origin)`, `mkResellerCtx(resellerId, origin)`, `mkAdminCtx(origin)`. These skip the JWT, so every importing file must be on the allowlist of `pnpm check:synthetic-context-usage`, with a reason.
- `withUser` is for a query about the caller's own account (preferences, password, passkeys, sessions, own profile). It takes the user of a verified token, never a `mk*Ctx()` context. Its third argument is `'PERSON_ONLY'` (an impersonation session is refused with `IMPERSONATION_OWN_ACCOUNT`) unless a screen the impersonator sees needs the read: then `'IMPERSONATOR_MAY_READ'`, which runs read-only for them, plus an entry with the reason in `apps/api-gateway/src/__tests__/own-account-access.ts`. `roviq_user` gets nothing by default: a new table or column it needs is a grant plus a `selfPolicies(table, column, commands)` policy in a migration, and a case in `signed-in-user-rls.integration.spec.ts`.
- `withAdmin` reads and writes every tenant. Institute or reseller code never hands it a caller-supplied id without first proving, under the caller's own context, that the row is theirs (`pnpm check:admin-context-reach`).
- Never `db.transaction`, `$transaction` or a bare `db.select` outside a wrapper.

## What RLS does not do for you

- **Foreign keys do not apply RLS**, and `WITH CHECK` sees only the new row's `tenant_id`. A row can therefore point at another institute's student, year or class. Before storing a caller-supplied id, read it through its `*Live` view inside the caller's `withTenant`, and check that related ids agree (the class belongs to the year, the section to the class).
- **A reference from one tenant table to another carries `tenant_id`**: declare it in the table's second argument with `sameTenantForeignKey('<table>_<column>_tenant_fkey', [table.xId, table.tenantId], [parent.id, parent.tenantId]).onDelete(…).onUpdate(…)`, not with `.references()`, and give the referenced table `uniqueIndex('<table>_id_tenant_key').on(table.id, table.tenantId)`. PostgreSQL then refuses a cross-institute reference for every role. `pnpm check:tenant-foreign-keys` fails on a plain key between two tenant tables; add the new key to the lists in `same-tenant-foreign-keys.integration.spec.ts` (`KEYS_WITH_COPIED_PARENT` unless the spec already has rows of the referenced table). An `ON DELETE SET NULL` reference cannot be declared this way (it would set `tenant_id` to NULL too): declare the column with no reference and a comment, add the key in a custom SQL migration as `ALTER TABLE "<table>" ADD CONSTRAINT "<table>_<column>_tenant_fkey" FOREIGN KEY ("<column>","tenant_id") REFERENCES "<parent>"("id","tenant_id") ON DELETE SET NULL ("<column>") ON UPDATE CASCADE;`, and list it in `SET_NULL_KEYS_IN_CUSTOM_SQL` (the check) and `SET_NULL_KEYS` (the spec). When the referenced table's `tenant_id` may be NULL (`files`, `roles`, `notifications`, `messaging_senders`: a row of no institute), the key cannot carry `tenant_id`: declare `sameTenantOrNoneForeignKey('<table>_<column>_tenant_or_none_fkey', table.xId, parent.id)`, add `CREATE TRIGGER "<table>_<column>_tenant_or_none" AFTER INSERT OR UPDATE ON "<table>" FOR EACH ROW EXECUTE FUNCTION check_same_tenant_or_none('<column>', '<parent>');` in a custom SQL migration (and the `<parent>_keep_referenced_tenant` trigger for a new referenced table; the check prints both statements), and list the key in `TENANT_OR_NONE_KEYS` of the spec. The read before the write stays in every case: it gives the right error.
- A rule that must hold on every code path belongs in the database too: GRANT, RLS policy, CHECK or trigger. Test it by attempting the forbidden write as the role.
- drizzle-kit enables row security on any table that has a policy; never call the deprecated `.enableRLS()` (`pnpm check:rls-coverage` refuses it). `FORCE ROW LEVEL SECURITY` is applied in custom SQL.
- Hard `DELETE` is blocked for `roviq_app` (`USING (false)`): it silently removes nothing.

## Tables

- Tenant-scoped table: spread `...tenantColumns` (tenant id, timestamps, `created_by` / `updated_by`, soft delete, `version`), an index starting with `tenant_id`, and `...tenantPolicies('table_name')`. Never write policy SQL inline.
- Any other mutable table: `...entityColumns` and its own `pgPolicy(...)` lines, one per role and command it needs. No policy may pass every row for the institute, reseller or person role (`privilege-manifest.integration.spec.ts` lists the two exceptions).
- Exempt from audit and soft-delete columns: append-only records (`audit_logs`, `auth_events`, `dlq_messages`, `consent_records`, `impersonation_sessions`, `notification_deliveries`), counters, and EE financial records (status only, never deleted).
- Every `pgTable` opts into RLS (`pnpm check:rls-coverage`); the exempt list is empty and an addition needs a security review.
- `created_by` / `updated_by` are NOT NULL with no default on purpose: pass the acting user's id, or `SYSTEM_USER_ID` for unattended work.
- Ids: ``.default(sql`uuidv7()`)``. Never `serial()`, `.defaultRandom()` or `gen_random_uuid()`.
- Tenant-authored names: `i18nText('name')` (jsonb `{ en, hi }`). Not for emails, usernames, codes or enums.
- Status is a domain `pgEnum` from `@roviq/common-types` (UPPER_SNAKE), never `isActive: boolean()`. Status and deletion are different things.
- Schema files live in `libs/database/src/schema/` by domain; the barrel re-exports every table; relations are in `schema/relations.ts` with `defineRelations()`.

## Soft delete and `*Live` views

- Every soft-deletable table has a `<table>Live` view (`security_invoker`, so RLS runs as the caller). **Read from the view, write to the base table.** `INSERT/UPDATE … RETURNING` target the base table.
- Delete with `softDelete(tx, table, id)`; a bulk one is an `UPDATE … SET deleted_at, deleted_by, updated_by … WHERE deleted_at IS NULL`. Restore with `restoreDeleted(tx, table, id)`. Never `db.delete()`.
- A read of the base table is allowed only for trash listings or where deleted rows must count (for example "was this student ever placed in this year"), and carries `// allow-base-read: <reason>`.
- Unique indexes are partial (`WHERE deleted_at IS NULL`) so a deleted row releases its key. An upsert on one needs the predicate too: `.onConflictDoNothing({ target: […], where: sql\`deleted_at IS NULL\` })`. Global on purpose: `users.email`, `users.username`, `resellers.slug`.
- Gates: `pnpm check:live-views` (no base-table reads in app code) and `pnpm check:live-views-coverage` (every soft-deletable table has its view).

## Queries

- `db.query.*` is the relational API (`with:` for relations). `tx.select().from()` is the SQL-like API (joins, aggregates). `with:` does not exist on `select()`. Never `db._query`.
- `drizzle({ schema, relations })`, and `DrizzleDB` is `NodePgDatabase<typeof schema, typeof relations>`.
- Zod from tables: `drizzle-orm/zod`, not `drizzle-zod`.
- **Name the columns a query returns.** `tx.select()` and `.returning()` with no argument return every column, also one added later. Write `tx.select({ id: t.id, … })` / `.returning({ id: t.id })`, or `namedColumns(table, KEYS)` with a key list declared beside the repository. `pnpm check:select-columns` refuses a whole-row query on a table in `SENSITIVE_TABLES` (add a new table with personal data or secrets there) and lets the count in `scripts/select-columns-baseline.json` only shrink.
- **The reseller role reads no person table except `users` and a column list of `user_profiles`** (`id`, `user_id`, `first_name`, `last_name`, `profile_image_file_id`, `search_vector`, `deleted_at`). It cannot read `user_profiles` through `userProfilesLive` (a view selects every column): reseller code reads the base table, filters `deleted_at IS NULL` itself and carries `// allow-base-read: reseller column privileges`. A reseller screen that needs another person column gets it in a migration (`GRANT SELECT (column) … TO roviq_reseller`), with the privilege manifest and `reseller-person-columns.integration.spec.ts` updated in the same change.
- **A raw `sql\`\``fragment inside a single-table`select`loses table names**:`${a.userId} = ${b.id}`renders as`"user_id" = "id"`and a correlated`EXISTS`then matches nothing (ROV-315). Use a join, a second statement with`inArray`, or the query builder's `exists(...)` with aliased tables, and cover it with an integration test.
- A self-join or a correlated subquery over the same view needs `alias(view, 'name')`.
- One statement per `tx.execute()`: PostgreSQL rejects several commands in a prepared statement.
- Give `tx.execute<Row>()` its row type: without one the result is a union that has no `rows`. A `date` or timestamp column of a raw query arrives as text (`createDrizzleDb` sets the parsers on the pool; `raw-execute-types.integration.spec.ts`), so build every `DrizzleDB` through `createDrizzleDb`.
- A failed query's error names the statement and holds no parameter values (`paramsInErrors` is off). Do not switch it on.
- Optimistic concurrency: `WHERE version = expected` and `version = version + 1`.

## Changing the schema

- Every database (dev, e2e, integration tests, staging, production) is built only by `drizzle-kit migrate` from `libs/database/migrations/`. A schema edit reaches no database until its migration exists: generate it, and Tilt's `db-push` resource applies it to this instance's database. `pnpm tilt trigger db-clean` rebuilds and re-seeds it. Never run `drizzle-kit push` or `pnpm db:*` yourself.
- A change that must reach other environments is a migration in `libs/database/migrations/` (one folder per migration): `pnpm nx run database:db:generate` from the schema, or `drizzle-kit generate --custom --name=<name>` for hand-written SQL (functions, triggers, FORCE RLS, partitioned-table indexes). On a Fable session migrations are written by Fable, not by a subagent.
- **Declare in the schema everything it can express**: tables, columns, indexes (partial, expression and GIN with an operator class included), unique rules and foreign keys. Custom SQL holds only what it cannot: functions, triggers, grants, FORCE RLS, partitions. An object made in custom SQL is invisible to `drizzle-kit generate` and drifts.
- **A new table starts closed.** An event trigger enables and forces row security the moment a table is created in `public`, and the institute, reseller and person roles get no privilege by default. The migration that creates the table grants each role exactly the commands (and, where narrower, the columns) its code uses, in custom SQL, and adds the lines to `libs/database/privileges.manifest.txt` (`UPDATE_PRIVILEGE_MANIFEST=1 pnpm vitest run --project integration privilege-manifest`, then read the diff: every added line is an access somebody now has). A `*_live` view starts with no privilege too when a generated migration creates or rebuilds it (adding a column rebuilds the table's view): the same custom SQL grants `SELECT` on it, and gives a rebuilt view back every privilege it had (the manifest lists them). A view that code locks through (`.for('update')`) also needs `UPDATE`. Never grant `DELETE` to the institute role, or a command no policy of the role can pass. Also: `pnpm check:migrations` builds an empty database from the chain and fails on a table without FORCE RLS, and on a schema change no migration carries.
- **Every pending migration runs in one transaction**, so a migration never holds `CONCURRENTLY`, `VACUUM` or `BEGIN`/`COMMIT` (`pnpm check:migration-statements`). Before launch the API is stopped while it migrates; after launch a migration must leave a schema the previous release still works with (expand and contract): `docs/deployment.md` → "Database migrations".
- `drizzle-kit` does not diff RLS policies, and a renamed policy makes `generate` ask questions: keep policy names stable.
- `drizzle-kit generate` also asks, for each foreign key that replaces another on the same table, whether it is a rename, and it refuses to ask without a terminal. Run it under one (`script -qfec "pnpm exec drizzle-kit generate …" /dev/null`) and choose "create" each time; then read the migration: it must hold one `DROP CONSTRAINT` and one `ADD CONSTRAINT` per key and no `RENAME`.
- After a schema change: update `scripts/seed*.ts`, grep `scripts/`, `e2e/` and the specs for old column names, and run the integration specs of the area (the test database migrates itself at the start of a run).
- Time-partitioned tables: create partitions only through `ensure_monthly_partition(parent, month_start)`, wire the two places the pattern needs (create migration, boot maintainer), and keep their indexes in custom SQL. Details: `docs/infrastructure.md` → "Time-partitioned tables".

## CASL

Abilities are stored on roles and on `Membership`, combined per request. Check with `@CheckAbility({ action, subject })` or `ability.can()`; never compare role names. Every pair must be reachable by a role (`ability-coverage.spec.ts`).

## Tests

Queries, RLS and constraints are tested in integration specs against the real database (`testing-integration` skill). A unit test with a mocked transaction proves nothing about SQL.
