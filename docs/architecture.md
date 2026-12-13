# Architecture

## System overview

```mermaid
flowchart LR
  browser[Browser] -->|pages| web[web<br/>Next.js, three portals]
  browser -->|GraphQL over HTTP and WebSocket| api[api-gateway<br/>NestJS]
  api --> pg[(PostgreSQL 18<br/>row-level security)]
  api --> redis[(Redis)]
  api --> s3[(Object storage<br/>S3-compatible)]
  api <--> temporal[Temporal<br/>workflows]
  api -->|events| nats[NATS JetStream]
  nats --> api
  nats --> notif[notification-service<br/>NestJS]
  notif --> pg
  notif --> out[Email, push]
```

- **web** renders the three portals and picks one from the host name. The browser then talks to
  the API directly.
- **api-gateway** is the only public backend. Every request carries a token of one scope
  (platform, reseller or institute) and runs in the database as that scope's role
  ([auth.md](auth.md)). Temporal workers run inside this process.
- **PostgreSQL** holds all institutes in one database and keeps them apart with row-level
  security ([security.md](security.md)).
- **NATS JetStream** carries domain events. The gateway consumes them for the audit log and for
  work that follows a change; **notification-service** consumes them to deliver notifications
  ([guides/events.md](guides/events.md)).
- **Redis** holds short-lived state: cached role abilities, login lockouts, one-time tickets.
- **Object storage** holds uploaded and generated files; the gateway signs a link per file.

## Repository layout

```text
roviq/
├── apps/
│   ├── api-gateway/           # NestJS GraphQL API (the only public backend)
│   ├── notification-service/  # NestJS, consumes NATS events and delivers notifications
│   └── web/                   # Next.js 16, one app for the three portals
├── libs/
│   ├── shared/                # Used by backend and frontend
│   ├── backend/               # NestJS libraries
│   ├── frontend/              # React libraries
│   └── database/              # Drizzle schema, RLS policies, migrations, seeds
├── ee/                        # Enterprise Edition (billing, payment gateways), own licence
├── mobile/                    # Android app: a private submodule, empty without access
├── e2e/                       # API e2e (Vitest) and UI e2e (Playwright) projects
├── tools/                     # Nx projects that own the shared `test:int` and `e2e` targets
├── scripts/                   # Seeds, database reset, instance tooling, the `check:*` gates
├── docker/                    # Compose files and service configuration
├── docs/                      # Start at docs/README.md
└── Tiltfile                   # Dev environment
```

### api-gateway

`apps/api-gateway/src/` has one directory per auth scope, and shared modules beside them:

| Directory                                                 | Holds                                                                                                                |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `admin/`                                                  | Platform-scope resolvers (`@PlatformScope`)                                                                          |
| `reseller/`                                               | Reseller-scope resolvers (`@ResellerScope`)                                                                          |
| `institute/`                                              | Institute-scope resolvers (`@InstituteScope`), one directory per domain (`student/`, `attendance/`, `timetable/`, …) |
| `auth/`, `passkey/`                                       | Login, tokens, impersonation, auth events, passkeys                                                                  |
| `audit/`                                                  | Audit interceptor, consumer and partition workflow (the resolvers live in each scope)                                |
| `casl/`                                                   | Ability guard and module                                                                                             |
| `dlq/`                                                    | Dead-letter consumer and service (the resolver lives in `admin/dlq/`)                                                |
| `files/`, `pdf/`                                          | File uploads and scanning, PDF generation                                                                            |
| `notification-inbox/`                                     | Each scope's in-app inbox, live feed and push device tokens                                                          |
| `public-verification/`                                    | Public certificate verification, no login                                                                            |
| `user-profile/`, `health/`, `common/`, `config/`, `nats/` | Own profile, health checks, shared helpers, configuration, transport wiring                                          |

Enterprise modules live in `ee/apps/api-gateway/src/` and are switched on with `ROVIQ_EE=true`.

### web

```text
apps/web/src/
├── app/[locale]/
│   ├── admin/       # platform portal
│   ├── reseller/    # reseller portal
│   └── institute/   # institute portal
├── components/      # components shared by the portals (docs/frontend.md → "Common components")
└── middleware.ts    # host name → scope (admin.* → /admin, reseller.* → /reseller, else /institute); content security policy
```

### Libraries

Every library is imported as `@roviq/<name>`, and every project is a pnpm workspace package
(`pnpm-workspace.yaml`: `libs/**`, `ee/**`, `apps/*`, `e2e/*`, `scripts`, `tests`). The name
resolves the way Node resolves any package, in every tool (tsc, Vitest, Next, `tsx`,
`drizzle-kit`, the dev servers):

- The importing project lists the library in its own `package.json` as `"workspace:*"`:
  under `dependencies` when source loads it at run time, under `devDependencies` when only spec
  and test files do. `pnpm install` then links it into that project's `node_modules`. The root
  `package.json` lists no library: the built apps would find that link before `dist/libs`.
- The library's `package.json` lists its entries in `exports`, pointing at source
  (`".": "./src/index.ts"`), one entry per sub-path some file imports
  (`@roviq/database/schema`, `@roviq/ui/lib/utils`). There is no pattern entry, so every
  sub-path in use is listed.
- `scripts/sync-workspace-packages.ts` writes both from the import sites (run
  `pnpm sync:workspace-packages`, then `pnpm install`); `pnpm check:workspace-packages` fails on
  an import a manifest does not list. A new library needs only its `package.json` with a name.
- `e2e/shared` is a package for its helpers' imports but no Nx project (`.nxignore`).
- The build copies each library's manifest into `dist/libs/<name>/`, where no `.ts` file exists.
  `pnpm build:backend` builds the two apps and runs `scripts/dist-manifests.ts`, which points
  every `exports`, `main` and `types` entry there at the compiled file and fails on one the build
  did not emit. It then links `dist/node_modules/@roviq` to `dist/libs` (a relative link), so
  `dist/apps/<app>/src/main.js` and the built libraries find each other by Node's upward walk and
  third-party packages still resolve from the root `node_modules`, and fails on a relative import
  of the emitted JavaScript that names no file. The e2e stack runs the built apps that way;
  `docker/Dockerfile.backend` copies `dist/libs` to `node_modules/@roviq` in the image.
- Third-party packages the backend apps load are listed under `dependencies` in the root
  `package.json`, because the built apps find them only in the root `node_modules`. The
  production backend images install the root package alone (`docker/Dockerfile.backend`, stage
  `prod-deps`), so a package listed anywhere else never reaches them. A package only the web app
  uses (Next.js, React, the UI kit) is listed by `apps/web` and each `libs/frontend/*` library
  that imports it, never by the root: it would then be installed into the backend images. A
  package both sides use (`zod`, `graphql`) stays in the root, where every project finds it; a
  web project lists it as well when a package it lists takes it as a peer (`graphql`,
  `graphql-ws` and `rxjs` for Apollo Client, `@casl/ability` for `@casl/react`), with the root's
  range and the root's locked version, or pnpm resolves that peer to another version. The root
  also lists `react` and `react-dom` under `devDependencies`, for the component tests' renderer.

| Package                   | Path                           | Purpose                                                                                                   |
| ------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `@roviq/common-types`     | `libs/shared/common-types`     | CASL subjects and actions, `AuthUser`, error codes, event patterns, state machines, date ranges           |
| `@roviq/domain`           | `libs/shared/domain`           | Value objects                                                                                             |
| `@roviq/request-context`  | `libs/shared/request-context`  | Per-request context (tenant, reseller, user, scope, correlation id)                                       |
| `@roviq/database`         | `libs/database`                | Drizzle schema, RLS policies, `withTenant` / `withReseller` / `withAdmin` / `withUser`, migrations, seeds |
| `@roviq/auth-backend`     | `libs/backend/auth`            | Scope guards, JWT strategy, context assertions                                                            |
| `@roviq/casl`             | `libs/backend/casl`            | Ability factory, `AbilityGuard`, `@CheckAbility`                                                          |
| `@roviq/audit`            | `libs/backend/audit`           | Audit decorators and emitter                                                                              |
| `@roviq/event-bus`        | `libs/backend/event-bus`       | `EventBusService`: one call publishes to NATS and GraphQL subscriptions                                   |
| `@roviq/nats-jetstream`   | `libs/backend/nats-jetstream`  | NestJS transport for NATS JetStream                                                                       |
| `@roviq/pubsub`           | `libs/backend/pubsub`          | GraphQL subscription pub/sub                                                                              |
| `@roviq/redis`            | `libs/backend/redis`           | Redis module and constants                                                                                |
| `@roviq/storage`          | `libs/backend/storage`         | S3-compatible object storage                                                                              |
| `@roviq/temporal`         | `libs/backend/temporal`        | Temporal client and embedded worker                                                                       |
| `@roviq/telemetry`        | `libs/backend/telemetry`       | OpenTelemetry and the Pino logger                                                                         |
| `@roviq/resilience`       | `libs/backend/resilience`      | Circuit breaker                                                                                           |
| `@roviq/crypto`           | `libs/backend/crypto`          | Encrypted fields                                                                                          |
| `@roviq/entitlements`     | `libs/backend/entitlements`    | Plan entitlement checks                                                                                   |
| `@roviq/groups`           | `libs/backend/groups`          | Group rule interpreter (JsonLogic)                                                                        |
| `@roviq/compliance`       | `libs/backend/compliance`      | Field maps for compliance exports                                                                         |
| `@roviq/notifications`    | `libs/backend/notifications`   | Notification types shared by the two backend apps                                                         |
| `@roviq/nestjs-graphql`   | `libs/backend/nestjs-graphql`  | Shared scalars and the paginated type                                                                     |
| `@roviq/testing`          | `libs/backend/testing`         | Integration-test harness                                                                                  |
| `@roviq/auth`             | `libs/frontend/auth`           | React auth context, login, token handling                                                                 |
| `@roviq/graphql`          | `libs/frontend/graphql`        | Apollo Client setup, generated types                                                                      |
| `@roviq/i18n`             | `libs/frontend/i18n`           | next-intl setup, formatting, form schemas                                                                 |
| `@roviq/ui`               | `libs/frontend/ui`             | Components (shadcn/ui), the form kit, the testid registry                                                 |
| `@roviq/ee-payments`      | `ee/libs/backend/payments`     | Payment gateway adapters                                                                                  |
| `@roviq/ee-database`      | `ee/libs/database`             | Billing schema and seeds                                                                                  |
| `@roviq/ee-billing-types` | `ee/libs/shared/billing-types` | Billing types shared with the frontend                                                                    |

## HTTP request correlation (ROV-80)

The gateway registers `CorrelationIdMiddleware` globally in `main.ts`, before request
parsing and auth middleware. Global registration also covers paths outside `/api`,
including 404 responses. Each request receives `req.correlationId` and a matching
`x-correlation-id` response header. A non-empty client header is preserved; a missing
or empty header generates a UUID. The `@CorrelationId()` GraphQL parameter decorator
reads the same value. Tenant context and audit consumers use this request value.

## Tech Stack

| Layer     | Technology                                                 |
| --------- | ---------------------------------------------------------- |
| Backend   | NestJS 12, GraphQL (Apollo Server 5), Drizzle ORM v1       |
| Frontend  | Next.js 16 (App Router, Turbopack), React 19               |
| UI        | Tailwind CSS v4, shadcn/ui, Radix UI, next-intl, date-fns  |
| Auth      | JWT (argon2id), Passport, @casl/ability                    |
| Database  | PostgreSQL 18 with Row Level Security                      |
| Cache     | Redis 7 (ioredis)                                          |
| Messaging | NATS 2.10 JetStream                                        |
| Monorepo  | NX 22, pnpm, Biome, TypeScript 7 (type-check) and 6 (emit) |
| Testing   | Vitest 5, @nx/vitest                                       |

## Key Design Decisions

### Multi-Tenancy: RLS over Schema-per-Tenant

- PostgreSQL Row Level Security on all tenant-scoped tables
- `app.current_tenant_id` session variable set via `withTenant()` helper
- Policy-based admin bypass: `roviq_admin` does NOT have `BYPASSRLS`. Instead, policies explicitly grant `roviq_admin` access via `FOR ALL USING (true) WITH CHECK (true)`.
- `FORCE ROW LEVEL SECURITY` on every table — without it, the table owner bypasses policies silently.
- `institutes` table has custom RLS: `roviq_app` reads its own row and updates that row's profile and locale columns (a column grant; `institute-own-row-update-rls.integration.spec.ts` lists them), `roviq_reseller` gets FOR ALL (GRANTs limit to SELECT + INSERT + UPDATE), `roviq_admin` gets full access.

### Platform vs Tenant Tables

- **Platform-level (custom RLS):** `users`, `institutes`, `institute_groups`, `resellers` — have per-role policies instead of tenant-scoped policies
- **Tenant-scoped (RLS via `tenantPolicies()`):** `memberships`, `profiles`, `roles`, `refresh_tokens`, `student_guardians`, `academic_years`, `standards`, `sections`, `subjects`, `institute_branding`, `institute_configs`, `institute_identifiers`, `institute_affiliations`, `user_identifiers`, `user_documents`, `user_document_files`, `user_addresses`, `timetables`, `timetable_sections`, `timetable_periods`, `timetable_entries`, `timetable_day_overrides`, and all business data
- Membership links User↔Institute. The institute role inserts one only for a user its own institute created or an active member (`docs/auth.md` → "People and phone numbers").

### DB Contexts

- **`withTenant(db, tenantId, fn)`**: sets `SET LOCAL ROLE roviq_app` + `app.current_tenant_id`. Used for institute-scope operations.
- **`withReseller(db, resellerId, fn)`**: sets `SET LOCAL ROLE roviq_reseller` + `app.current_reseller_id`. Used for reseller-scope operations.
- **`withAdmin(db, fn)`**: sets `SET LOCAL ROLE roviq_admin`. Used for platform admin operations and cross-tenant queries.
- **`withUser(db, user, access, fn)`**: sets `SET LOCAL ROLE roviq_user` + `app.current_user_id`. `access` is `'PERSON_ONLY'` (an impersonation session is refused) or `'IMPERSONATOR_MAY_READ'` (it runs read-only; each such call site is listed in `own-account-access.ts`). Used in any scope when a signed-in person acts on their own account: preferences, password, passkeys, sessions, own profile and phone, own group memberships, own platform notifications. It takes the user of a verified token (`SignedInUser`); a `mk*Ctx()` context does not compile. What the role may reach: `docs/auth.md` → "Own-account operations run as the person".
- `withTrash` no longer exists — soft-delete visibility moved to the application layer (see "Soft-Delete via Live Views" below).

### Soft-Delete via Live Views

- Every soft-deletable table (every table that spreads `tenantColumns` / `entityColumns`) has a corresponding `<table>_live` PostgreSQL view created `WITH (security_invoker = true)`. The view body is `SELECT * FROM <table> WHERE deleted_at IS NULL`.
- `security_invoker` is critical: it makes the view evaluate RLS as the **calling** DB role (`roviq_app`/`roviq_reseller`/`roviq_admin`) instead of the view owner. Without it, an `roviq_app` connection would read every tenant's rows because RLS would evaluate as the owner. PG 15+ supports it; PG 18 inlines the view with the underlying partial index for free.
- Views are declared in `libs/database/src/schema/live-views.ts` via `pgView('<table>_live').as((qb) => qb.select().from(<table>).where(isNull(<table>.deletedAt)))` and exported as `<table>Live` (e.g. `subjectsLive`, `studentProfilesLive`).
- **Read** through the view: `tx.select().from(subjectsLive)`. **Write** to the base table: `tx.insert(subjects)…`, `tx.update(subjects)…`, `softDelete(tx, subjects, id)`.
- RLS policies are now **tenant-only** (`tenantPolicies()` no longer carries `deleted_at IS NULL`). The previous `*_app_select_trash` policies and `app.include_deleted` toggle were removed; their behaviour collapses into "query the base table directly with `isNotNull(deletedAt)`" for trash listings.
- CI guard: `pnpm check:live-views` (script at `scripts/check-live-views.ts`) fails when code in the apps or in `libs/backend/` (except the test fixtures) reads a soft-deletable base table (`.from()`, a join or an `alias()`) outside `__tests__/`; its table list is derived from the `*Live` exports. Annotate intentional admin/break-glass cases with `// allow-base-read: <reason>`.
- Schema-side CI guards: `pnpm check:live-views-coverage` (`scripts/check-live-views-coverage.ts`) walks every `pgTable` in `libs/database/src/schema/` and `ee/libs/database/src/schema/` and fails when a soft-deletable table (spreads `tenantColumns`/`entityColumns` or declares `deletedAt:`) has no matching `<table>Live` export in `live-views.ts`. `pnpm check:rls-coverage` (`scripts/check-rls-coverage.ts`) fails when a `pgTable` definition lacks any RLS indicator (`tenantPolicies` / `userScopedPolicies` / `filePolicies` / `pgPolicy`), when a table has no policy line in the privilege manifest, and when a schema file still calls the deprecated `.enableRLS()`. Its exemption set `RLS_EXEMPT_BASENAMES` is empty, and adding a table to it needs a security review first. `group_memberships` is `roviq_admin`-only: one admin policy, no table privilege for `roviq_app` or `roviq_reseller` (ROV-90). The account's own tables keyed by `user_id` (`user_profiles`, `phone_numbers`) use `userScopedPolicies()`: readable only where the user holds a membership in the current tenant (or, for a reseller, in its institutes or on its team), writable only by `roviq_admin`. What an institute records about a person is the institute's own row under `tenantPolicies()`: `tenant_user_profiles`, `user_identifiers`, `user_documents` with `user_document_files`, and `user_addresses`. A row of `user_identifiers`, `user_documents` or `user_addresses` can be added for, or moved to, only a person with a membership row in that institute, an ended one included (trigger `guard_tenant_person`, for every role). `roviq_app` holds a column read on `user_identifiers` that leaves out `value_encrypted`, and `user_identifiers_live` does not select it. A CHECK keeps every value column of a removed identity number empty. `users` has the same two read rules on `id`, and `roviq_app` and `roviq_reseller` hold column grants that leave out `password_hash` and `token_version`; `users_live` therefore selects neither column, and the platform code that needs them reads `users` with `deleted_at IS NULL`. `auth_providers` (passkeys) is `roviq_admin`-only. Because an institute reads only its own members, the audit log of an institute or reseller shows a platform or reseller actor who is not a member by their side ("Roviq platform", "Reseller") instead of a name.
- **Privileges start from nothing and are written down.** The institute, reseller and person roles (`roviq_app`, `roviq_reseller`, `roviq_user`) get no privilege on a new table by default, and the event trigger `enforce_table_row_security` enables and forces row security on every table created in `public`. Each role holds only the commands its code issues: no `DELETE` for the institute role, no write on `audit_logs` (the audit writer and the platform insert), `UPDATE (group_id, updated_at)` on `institutes` for the reseller role (and its update policy accepts only a group of the same reseller), and no privilege that no policy of the role could pass. `libs/database/privileges.manifest.txt` lists every table and column privilege of those roles, of `roviq_audit_writer` and `roviq_pooler`, and every row policy; `privilege-manifest.integration.spec.ts` compares it with the database in both directions, so a new grant or a changed policy shows as a reviewed diff in the same pull request. On a `*_live` view a role holds `SELECT`, plus `UPDATE` where it may update the table (PostgreSQL needs it for `SELECT … FOR UPDATE` through the view).
- **A reseller reads about a person only what its own screens show.** `roviq_reseller` reads the account through `users_live` (no `password_hash`, no `token_version`) and, of `user_profiles`, a list of columns: `id`, `user_id`, `first_name`, `last_name`, `profile_image_file_id`, `search_vector` and `deleted_at`. That is what the reseller team page, an institute's Users tab and the user search show. The role holds no privilege on any other person table: a person's details (`tenant_user_profiles`, `user_addresses`, `user_documents`, `user_document_files`, `user_identifiers`, `phone_numbers`), their place in an institute (`student_profiles`, `staff_profiles`, `staff_qualifications`, `guardian_profiles`, `student_guardian_links`), admission (`enquiries`, `admission_applications`, `application_documents`, `application_document_files`) and their records (`student_academics`, `attendance_entries`, `exam_marks`, `co_scholastic_assessments`, `report_card_instances`, `issued_certificates`, `tc_register`, `leaves`, `leave_files`, `consent_records`). A reseller screen that needs one of these gets the columns it shows in a migration of its own. The `user_profiles_live` view selects every column, so the role cannot read `user_profiles` through it: reseller code reads the base table and filters `deleted_at` itself. No reseller operation reads a student's or an applicant's documents: file download is an institute-scope operation. `reseller-person-columns.integration.spec.ts` attempts each read as the role.
- **A query names its columns.** `pnpm check:select-columns` (`scripts/check-select-columns.ts`) finds `select()` and `returning()` with no argument in the backend apps and libraries. On a table in its `SENSITIVE_TABLES` list (account, profile, identity, session and secret tables) it always fails; elsewhere it compares the count per file with `scripts/select-columns-baseline.json`, which may only shrink. `namedColumns(table, KEYS)` from `@roviq/database` builds the column object from a key list.
- **A reference between two tenant tables carries `tenant_id`.** It is declared with `sameTenantForeignKey()` (`libs/database/src/schema/common/columns.ts`) on `(column, tenant_id)` to the referenced table's `(id, tenant_id)`, which has a unique index `<table>_id_tenant_key`. PostgreSQL then refuses a row that names another institute's row for every role, the platform role included; while the column is NULL the key is not checked. The repository still reads a caller-supplied id under the caller's context first, because that read gives the entity's own not-found error. A reference that is cleared when its row is deleted (`ON DELETE SET NULL`) cannot be declared this way: a key on two columns would set `tenant_id` to NULL as well, and Drizzle cannot declare PostgreSQL's `SET NULL (column)` form. For such a column the schema declares no reference, and a custom SQL migration adds the key `<table>_<column>_tenant_fkey` with `ON DELETE SET NULL ("<column>")`; the column is listed in `SET_NULL_KEYS_IN_CUSTOM_SQL`. `pnpm check:tenant-foreign-keys` (`scripts/check-tenant-foreign-keys.ts`) fails on a key to a table whose `tenant_id` is never NULL that does not include `tenant_id`, on a listed `SET NULL` column that the schema gives a reference, and on one no migration adds. `same-tenant-foreign-keys.integration.spec.ts` attempts every key as `roviq_admin`, and for a `SET NULL` key deletes the referenced row and expects the one column cleared with `tenant_id` kept.
- **A reference to a table whose rows may belong to no institute names the same institute or none.** `files` (a person's file), `roles` (a system role), `notifications` and `messaging_senders` (the platform's) have a `tenant_id` that may be NULL, so a key to them cannot carry `tenant_id`. Such a key is one column, declared with `sameTenantOrNoneForeignKey()` and named `<table>_<column>_tenant_or_none_fkey`, and two triggers added in custom SQL hold the rule. `<table>_<column>_tenant_or_none` (function `check_same_tenant_or_none`) refuses an insert or update whose referenced row belongs to another institute; `<referenced>_keep_referenced_tenant` (function `keep_referenced_tenant`) refuses moving a row to an institute while a row of another institute names it. Both refuse with SQLSTATE `23503` and the trigger's name as the constraint, for every role. They run as their owner, because the writing role may not be allowed to read the other row, and they take the row locks a foreign key takes, so two transactions cannot pass each other. `pnpm check:tenant-foreign-keys` fails on a one-column key between two tenant tables that is not declared this way, that points at a table whose `tenant_id` is never NULL, or whose triggers no migration adds; no key is exempt. The same spec attempts each of them: another institute's row refused, its own institute's row and a row of none accepted, and the referenced row's move refused. "None" means no other owner either: a row that belongs to a reseller (`reseller_id` set) may be named only by an institute of that reseller, and a key may fix the `scope` its referenced rows must have (a membership's role is always an institute role, never a platform or reseller one).

### CASL Authorization

- Role abilities stored as JSON in the `roles` table, cached in Redis (5min TTL)
- Per-membership ability overrides in `memberships.abilities` field
- Condition placeholders (`${user.id}`, `${user.tenantId}`) resolved at request time
- Same `AppAction`/`AppSubject` types shared between backend and frontend via `@roviq/common-types`

### Response scope check

A last check after the guards, RLS and the ability rules, in case one of them is wrong. `ResponseScopePlugin` (`apps/api-gateway/src/common/response-scope/`) is an Apollo plugin on every query and mutation. When the caller is institute scope it walks each value a resolver returned, to any depth, and compares every `tenantId` / `tenant_id` in it with the caller's institute; for a reseller caller it compares every `resellerId` / `reseller_id` with the caller's reseller. It reads resolved values, not the GraphQL response, so a column the client did not select is checked too.

- It checks the value of every root field and of every field below it whose value did not come straight off its parent object, which is every `@ResolveField` that loads rows of its own. It is a plugin and not a Nest interceptor because `fieldResolverEnhancers` would run every global guard and interceptor once per field.
- A failed check is logged at error level with the operation, the field, the caller's scope and the two ids (no row data), counted in the gauge `api_foreign_scope_responses_recent` (labels `scope` and `reason`; the last 15 minutes of this process, 0 included), and the whole response is replaced with one `INTERNAL_ERROR`, so the caller gets no part of it. The alert `api_foreign_scope_response` reads the gauge; its runbook is [A response was refused by the scope check](runbooks/response-scope-check.md).
- It fails closed on size: a value holding more than 1,000,000 objects (`MAX_SCAN_NODES`: 100 objects per row of the largest page, 10,000 students) is not read to the end and fails the check with reason `too_large`. Reason `foreign_id` is an id that is not the caller's.
- `RESPONSE_SCOPE_CHECK` sets the mode: `refuse` (default, in every environment), `report` (log and count, still send) or `off`.
- Not checked: platform callers, an institute caller's `resellerId`, a reseller caller's `tenantId` (it reads many institutes), and subscriptions (graphql-ws does not pass through Apollo's request pipeline). A refused mutation has already committed its write, and its audit entry says it succeeded.
- `FOREIGN_SCOPE_ALLOWED` (`response-scope.allowlist.ts`) names root operations that may carry a foreign id, each with its reason; the fields under such an operation are not checked either. Its entries are `switchInstitute`, which answers with the caller's own session in the institute being switched to, and `myMemberships`, which lists the caller's own memberships. An entry needs a security review.

### Stores outside PostgreSQL

Row security covers PostgreSQL only. Every other store is scoped by the name or the filter the code gives it, so each has one place that builds the name, and `pnpm check:store-keys` (`scripts/check-store-keys.ts`) keeps the code in that place. A file that is right as it is goes in the script's `STORE_KEY_ALLOWLIST` with its reason.

| Store                 | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Kept by                                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Redis                 | A key is a named prefix plus an id the server holds: the user, institute, reseller, role or membership id from the token or the database, or a random secret the server issued (a WebSocket ticket, a passkey challenge). The gateway's prefixes are in `apps/api-gateway/src/auth/redis-keys.ts`, the notification service's in `libs/backend/redis/src/notification-keys.ts`; a library keeps its own constant (`casl:role:`, `entitlements:`). The role cache of an institute caller is keyed by role and institute. | The check refuses a Redis call whose key starts with typed text.                                                 |
| Temporal              | A client names a workflow in one operation only (`bulkImportProgress`). Such an id is built with `tenantWorkflowId(kind, tenantId, unique)` and checked with `isTenantWorkflowId` (`@roviq/temporal`) before the handle is taken; another institute's id answers not found. Every other workflow id is built by the server from a row it has just read, and no request carries it.                                                                                                                                      | The check refuses `workflow.getHandle(` or `temporal.signal(` in a file that does not call `isTenantWorkflowId`. |
| Object storage        | A key is `institutes/{tenantId}/…`, `resellers/{resellerId}/…` or `users/{userId}/…` plus the purpose and the file's id (`storage-keys.ts`); the owner part comes from the token, never the request. A link is signed only from a `files` row read under the caller's context. Lifetimes are constants in `file.service.ts`.                                                                                                                                                                                            | The check refuses a storage client call outside `apps/api-gateway/src/files/`.                                   |
| NATS events           | The publisher sets the `tenant-id` header from the request context, and a payload's `tenantId` is written by the service from its own context. A consumer parses the payload with its schema and never takes the institute from a value a client typed; an event a client causes (a notification seen) carries ids that the consumer looks up again.                                                                                                                                                                    | `pnpm check:direct-nats-emit`, `pnpm check:event-handlers`                                                       |
| GraphQL subscriptions | An institute or reseller subscription has a `filter` that compares the payload's institute or reseller with the token and refuses a payload that names none, or it listens on a topic built from the signed-in user's id.                                                                                                                                                                                                                                                                                               | The check refuses a `@Subscription` outside `admin/` without a `filter`.                                         |
| In-process loaders    | A `DataLoader` lives in a request-scoped provider, or is created with `cache: false`.                                                                                                                                                                                                                                                                                                                                                                                                                                   | The check refuses any other.                                                                                     |

### NestJS Build: @nx/js:tsc (not webpack)

- NestJS apps use `@nx/js:tsc` executor for builds
- The web app runs `next build`, `next dev` and `next start` (Turbopack) through plain targets in
  `apps/web/project.json`; no Nx plugin wraps Next.js, and `next.config.js` is a plain Next config
- The workspace builds nothing with webpack; the one installed copy belongs to the Temporal
  worker, which bundles workflow code with it
- The only Nx plugins are `@nx/js` (builds), `@nx/vitest` and `@nx/playwright` (inferred `test`
  and `e2e` targets). They bring `@nx/eslint`, `@nx/jest` and ESLint as their own dependencies;
  nothing in the repository runs them

### TypeScript: two compilers

Two TypeScript packages are installed, under two names in the root `package.json`:

| Name           | Package                                                                            | Used by                                                                                                                                            |
| -------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typescript-7` | `typescript` 7 (the native compiler)                                               | The `tsc` command: every `typecheck` target, `pnpm typecheck`, `pnpm typecheck:watch`                                                              |
| `typescript`   | `@typescript/typescript6` (the TypeScript 6 JavaScript API; its command is `tsc6`) | Tools that load the compiler as a library: `@nx/js:tsc` builds, GraphQL codegen's config loader, the `scripts/check-*.ts` checks that parse source |

`next build` type-checks with the `tsc` command of the package it finds as `typescript` from
`apps/web`. The web app's own `package.json` maps that name to TypeScript 7 (keep its version
equal to `typescript-7` in the root), so the build and the `typecheck` target use one compiler.

TypeScript 7 has no JavaScript compiler API under the name `typescript`, so a tool that calls
`require('typescript')` needs the TypeScript 6 package. A project's code is therefore checked by
TypeScript 7 (`typecheck`) and emitted by TypeScript 6 (`build`); the gate and CI run both.

- `tsconfig.base.json` has no `baseUrl` (TypeScript 7 removed it). Its `paths` hold only the web
  app's `@web/*` and `@web-messages/*`; `@roviq/*` resolves through the workspace packages
  ("Libraries" above).
- The backend apps and every library they build are ES modules (`"type": "module"`), compiled with
  `"module": "nodenext"` from `tsconfig.base.json`. A relative import names the real source file,
  `./x.ts` or `./x/index.ts`: `rewriteRelativeImportExtensions` makes the build emit `./x.js`, and
  `allowImportingTsExtensions` lets the configs that only type-check (the web app, the scripts)
  read those sources. The emitted `.d.ts` files keep `./x.ts`, which TypeScript resolves to
  `./x.d.ts`. Biome's `useImportExtensions` fails a relative import without its extension in
  these packages (`pnpm lint`).
- A CommonJS package is imported the way Node sees it from an ES module: a named import only of
  what its ES namespace exports, a default import of a TypeScript-compiled package
  (`__esModule`) only when its default is meant to be `module.exports`
  (`import { GraphQLJSON } from 'graphql-type-json'`, not the default), and a deep import with its
  file extension (`razorpay/dist/utils/razorpay-utils.js`). Vitest's interop is looser than
  Node's, so only a start of the app proves them.
- TypeScript 6 leaves the `.ts` of an `import()` inside a legacy-decorated class; such an import
  lives in a module-level function (`ee/apps/api-gateway/src/ee.module.ts`), and
  `scripts/dist-manifests.ts` fails the build on a specifier like it.
- `tsconfig.base.json` sets `rootDir` to the workspace root: a library's `exports` point at its
  source, so every project's `typecheck` compiles the sources of the libraries it imports. A
  `build` reads a buildable library's declarations from `dist/libs/<name>` instead: `@nx/js:tsc`
  maps the library's name to its build output. A sub-path import (`@roviq/database/schema` in
  `ee/libs/database`) has no such mapping and reaches the source through `node_modules`, which
  TypeScript type-checks but does not emit.
- Every project has a `typecheck` target (`nx.json` → `targetDefaults`): `tsc --noEmit` on its
  `tsconfig.spec.json`, which includes the source and the spec files. The spec configs of the
  backend projects use `"moduleResolution": "bundler"`, because Vitest runs those files, not Node.
  `scripts/` is a project too and checks `scripts/tsconfig.json`, with bundler resolution because
  `tsx` runs it. It imports from `web` and the libraries, so no buildable project may depend on
  it: `libs/database` holds a spec that imports a script and declares `"!scripts"` under
  `implicitDependencies`, or its build would also build `web`.
- A dependency patch (`pnpm patch-commit` writes it under `patches/` at the root) is listed under
  `pnpm.patchedDependencies` in `package.json`, and nowhere else
  (`tests/patches-registered.spec.ts`): with a second list in `pnpm-workspace.yaml`,
  `pnpm patch-commit` dropped an entry it did not add. No dependency is patched today.

### GraphQL Schema: In-Memory

- `autoSchemaFile: true` — schema generated in memory, no file written to disk
- Avoids file watcher loops with NX dev server

### Event Architecture

- **EventBusService**: publishes to both NATS JetStream (for cross-service) and GraphQL PubSub (for subscriptions) in a single `emit()` call
- **Event payloads**: a subject is declared in `EVENT_PATTERNS` (`libs/backend/nats-jetstream/src/streams/event-patterns.ts`) together with its Zod payload schema (`libs/backend/nats-jetstream/src/streams/event-schemas.ts`). `EventBusService.emit` takes the payload type from that schema and parses the payload before publishing, everywhere except when `NODE_ENV` is `production`; a payload that fails the parse throws and is not published. `NATS_VALIDATE_PAYLOADS=true` or `false` forces the check on or off.
- **GraphQL Subscriptions**: 8 subscriptions across 3 scopes with tenant/reseller filtering via `graphql-ws`
- **Temporal**: used for long-running workflows (institute setup pipeline, audit partition management)
- **JetStream consumers**: `apps/notification-service` consumes the `NOTIFICATION` stream; `apps/api-gateway` connects `JetStreamServer` too and consumes `ACADEMIC_YEAR.activated`, `SECTION.deleted`, `STUDENT.*` and `GROUP.rules_updated` for the student year rollover and group invalidation (durables `gateway-<subject>`). Subject list and rules: `docs/guides/events.md` → "api-gateway consumers".
- **JetStream retention**: every business stream uses `workqueue` retention so each message is dispatched to exactly one durable handler. The `NOTIFICATION` stream is the single exception — it uses `interest` retention because workqueue retention rejects overlapping consumer filters. `interest` fans out to every bound consumer and retains each message until all have acked. Stream config lives in `libs/backend/nats-jetstream/src/streams/stream.config.ts`.

### Service Layer Rules

- Services ONLY talk to repositories — never import `DRIZZLE_DB`, `withAdmin`, or Drizzle tables
- Services return repository `Record` types — GraphQL handles mapping via `@ObjectType` decorators
- Each status transition is a named domain mutation (`suspend()`, not `updateStatus('SUSPENDED')`)
- `BusinessException` with `ErrorCode` enum for all business errors (not generic `BadRequestException`)

### Error Handling (ROV-83)

Every GraphQL error reaches the client as `{ message, extensions: { code, statusCode } }` — nothing else, except the string `details` a `BusinessException` names in its third argument (`ROLL_NUMBER_TAKEN` carries `holderStudentProfileId`), which are copied into `extensions` and cannot replace `code` or `statusCode`. The frontend reads one with `extractGraphQLErrorDetail(error, key)` from `@roviq/graphql`. No `originalError`; a `stacktrace` only when `NODE_ENV=development`.

- **Codes** live in `ErrorCode` (`libs/shared/common-types/src/lib/error-codes.ts`); `ERROR_STATUS` maps each to one HTTP status. Throw `new BusinessException(ErrorCode.X, message)`. The message is English and for logs/developers — the frontend translates the code. `BusinessException` is a plain `Error` with `code`, `statusCode` and `details`, not a NestJS class: `@roviq/common-types` and `@roviq/domain` load in the browser and on a phone, and `client-safe-imports.spec.ts` fails when either imports a server package.
- **`GraphqlExceptionFilter`** (`apps/api-gateway/src/common/filters/`, registered as `APP_FILTER`) converts whatever a guard, pipe, interceptor or resolver throws into that shape, on HTTP and graphql-ws alike. On a non-GraphQL route it hands a `BusinessException` to Nest as an `HttpException` with the body `{ statusCode, error: <code>, message }` (`toHttpException`); everything else keeps Nest's default HTTP error body.
- **`createGraphqlErrorFormatter`** (Apollo `formatError`) is the last stop for errors that never pass a Nest filter — field resolvers and field middleware. Request-level errors from graphql-js / Apollo (`GRAPHQL_VALIDATION_FAILED`, `GRAPHQL_PARSE_FAILED`, `BAD_USER_INPUT`) keep their own code and carry no `statusCode`.
- **Code resolution**: `BusinessException.code`; a plain Nest `HttpException` (framework-thrown, e.g. the throttler) falls back to its HTTP status (`400 BAD_REQUEST`, `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `409 CONFLICT`, `422 UNPROCESSABLE_ENTITY`, `429 TOO_MANY_REQUESTS`).
- **Anything that is neither a `BusinessException` nor an `HttpException`** is a server fault, and so is a `BusinessException` whose code maps to a 5xx status: the client gets `INTERNAL_ERROR` / "Internal server error", and the real error is logged at `error` level with the request's correlation ID. A third-party library that rejects on bad client input (e.g. `@simplewebauthn/server` on a challenge mismatch) must be translated to a coded 4xx at the call site.
- **A unique index the user's input can hit** is mapped in the repository write: `.catch(mapUniqueViolation({ <constraint>: () => new BusinessException(ErrorCode.X, …) }))` on the `withTenant`/`withReseller`/`withAdmin` call (`@roviq/database`). It reads the constraint name from the driver error's `cause`; any other failure is rethrown unchanged. A code for a taken value is HTTP 409 and has copy in `apps/web/messages/{en,hi}/error.json`; a repeated id inside one input is refused earlier with `@ArrayUnique()`.
- **DTO validation** fails as `VALIDATION_FAILED` with the validator messages joined by `; ` (`validationExceptionFactory` in `@roviq/nestjs-graphql`, shared by `main.ts` and the integration harness).
- **`UNAUTHENTICATED` and `SESSION_EXPIRED` are the only codes that make the Apollo client refresh the session** (`libs/frontend/graphql/src/lib/client.ts`). Do not reuse them for anything else.

### Field Resolver Pattern: scope-specific joins without duplicating ObjectTypes

When a query in one scope (e.g., admin) needs extra joined fields on a shared `@ObjectType` (e.g., `InstituteModel`), use a scope-specific `@ResolveField` resolver class instead of creating a parallel `AdminInstituteModel`. This avoids duplicating the full ObjectType.

Guards do not run on field resolvers (`fieldResolverEnhancers` is not set), so a field that not every caller of the type may read checks `@CurrentUser()` in its method.

**Two of the resolver layers on `InstituteModel`:**

- **`InstituteFieldResolver`** — all scopes; an institute caller only for its own institute. Exposes lazy join fields: `branding`, `config`, `identifiers`, `affiliations`.
- **`AdminInstituteFieldResolver`** — null for everybody but the platform. Exposes `resellerName` and `groupName`, batched via DataLoader to eliminate N+1.

**N+1 protection via request-scoped DataLoader:**

`AdminInstituteLoaders` is registered as `@Injectable({ scope: Scope.REQUEST })`. A new instance is constructed per GraphQL request; all `.load(id)` calls within the same request batch into at most 2 extra DB round-trips regardless of page size.

```text
AdminInstituteFieldResolver
  └─ injects AdminInstituteLoaders (Scope.REQUEST)
       ├─ resellerName DataLoader → SELECT id, name FROM resellers WHERE id = ANY($1)
       └─ groupName   DataLoader → SELECT id, name FROM institute_groups WHERE id = ANY($1)
```

**Rule:** Field-only resolver classes (no `@Query`/`@Mutation`/`@Subscription`) carry no guard: it would never be called. The scope-guard meta-test (`scope-guard-meta.spec.ts`) uses `declaresRootOperations()` to tell them from root resolvers and refuses a guard on them.

### Per-role primary nav

The bottom tab bar and per-portal `defaultSlugs` fallback (see
[frontend.md](frontend.md#responsive-layout--bottom-tab-bar)) are backed by a
small GraphQL surface owned by the Identity Service module group:

- **`Role.primaryNavSlugs: [String!]!`** — curated symbolic slugs for the role.
  Empty list means "use the portal's `defaultSlugs`".
- **`me.primaryNavSlugs: [String!]`** — convenience field on the auth payload;
  resolves to the active membership's role's `primaryNavSlugs` so the web app
  can build the bottom tab bar without a second round-trip.
- **`instituteRoles: [Role!]!`** — `@InstituteScope`, CASL `read Role`. Lists
  all roles in the current tenant for the customization UI.
- **`updateRolePrimaryNav(input: { roleId, slugs }): Role!`** — `@InstituteScope`,
  CASL `update Role`. Validates `slugs.length <= MAX_PRIMARY_NAV_SLUGS` (4),
  uniqueness, and that every entry is a member of `NAV_SLUGS` (from
  `@roviq/common-types`).

Storage is `roles.primary_nav_slugs jsonb` (default `'[]'::jsonb`); the column
was added in migration `20260429031547_stormy_dragon_lord`. Decoupling the
persisted slug from the route/icon/label keeps URL refactors out of the DB —
a renamed page only updates the per-portal `navRegistry`.

### Institute Service

See `docs/features/institutes.md` for full documentation of the institute module including schema, resolvers, RLS, events, and Temporal workflow.

### Attendance, Leaves & Holidays

See `docs/features/attendance.md` for the full attendance + leaves + holidays pipeline — schema, RLS, modules, GraphQL surface, events, integrations, the permissions matrix, and the same-day edit window / admin override semantics.

### Timetable

See `docs/features/timetable.md` for the timetable feature — the 5-table normalized model (`timetables`, `timetable_sections`, `timetable_periods`, `timetable_entries`, `timetable_day_overrides`), single-active + teacher-double-booking partial-unique backstops, the period-grid generation algorithm, named status transitions, conflict detection, and the per-date override model that replaces daily snapshots.

### Examinations & Report Cards

See `docs/features/examinations.md` for the offline-examination feature — the 12-table model (grade schemes + bands, exam terms, exams, datesheet, marks, NEP subject topics + topic assessments, co-scholastic areas + assessments, report-card templates + per-student instances), the `EXAM` / `REPORT_CARD` state machines, pure grading/aggregation math (weighted term percentage, GPA, dense ranking), the GraphQL surface with granular CASL, and the server-rendered report-card PDF.

## Notifications

- Domain events on the `NOTIFICATION` stream are consumed by `apps/notification-service`, which writes the in-app row to PostgreSQL and sends through the channel adapters (`smtp` for email, `fcm` for push, `cloud` for WhatsApp, `http` for SMS).
- An SMS is a registered template: its id and variable values, never free text. Settings and rules: `docs/deployment.md` → "SMS".
- A WhatsApp message goes through a sender (`messaging_senders`: the institute's own number, else the platform's) and a template approved on that sender's provider account; the provider's webhook (`/webhooks/whatsapp` on the notification service) records delivery reports, stop requests and template status changes. The notification service registers the code's templates on each account itself (`WhatsAppTemplateSyncWorkflow`, started by the event `NOTIFICATION.whatsapp_templates.sync_requested` the gateway emits, and at start when the templates changed) and keeps their state in `messaging_templates`; a template not approved on the account under its declared category is skipped as `no_template` before the provider is called (`delivery/whatsapp/template-sendability.ts`). Rules and settings: `docs/deployment.md` → "WhatsApp alerts".
- Failover inside a channel: a channel may list several providers, first choice first. When one cannot send now (unreachable, rate limited, sender or account blocked) the same attempt goes to the next; a refusal of the message or the recipient does not move on. On WhatsApp the move is from an institute's own sender to the platform's. Either way the attempt writes one delivery row, naming the provider and sender that sent it, or the last one tried. Each error code's class is in `apps/notification-service/src/delivery/adapters/adapter-errors.ts`; settings: `docs/deployment.md` → "Notification delivery". A flow (below) moves between channels when a message did not arrive.
- Rate limit (`delivery/rate/sender-rate-limiter.ts`): each WhatsApp sender sends at most its `messages_per_second` in any one second, counted in Redis by one Lua script, so every notification-service instance shares the count. One sender messages one person at most once in 6 seconds, and a digest leaves 30% of each second to other messages. A message without a free slot waits (`DEFERRED`, `rate_limited`). A caller that cannot defer (a secret type, the canary) waits out a hold by the per-person gap or the sender's own window of at most 7 seconds (`MAX_UNDEFERRABLE_WAIT_MS` in `delivery/channel-sender.ts`) and takes the token once more; a longer hold, a provider throttle or a second refusal is `SKIPPED` `rate_limited`. When the provider answers "too many", the sender pauses for its `Retry-After`, or without one its rate halves and doubles back every 5 minutes.
- Circuit breaker (`delivery/rate/provider-breaker.ts`), in Redis, one per WhatsApp sender and one per channel provider: 5 failures that mean "cannot send now" within 60 seconds open it; after 60 seconds one probe goes through and its answer closes or reopens it. While a breaker is open nothing is sent through it: the attempt moves to the next provider, or for an institute's own sender to the platform's, else it waits (`DEFERRED`, `provider_paused`). A blocked sender or account opens it at once, and a blocked WhatsApp sender is also set `BLOCKED`; the platform admin's activate clears its breaker and throttle. Held messages retry for about 8 hours (`MAX_HELD_DEFERRALS`) before the flow gives up on the channel.
- A test institute (`institutes.is_demo`) is messaged only at allow-listed addresses: the channel gate (`delivery/channel-gate.ts`, through `delivery/sandbox-gate.ts`) records any other send as `SKIPPED` / `sandbox_not_allowed` before a provider is called, for every channel and for sign-in codes of its accounts. Settings: `docs/deployment.md` → "Sandbox institute".
- Regular notification types run through Temporal workflows (flow and digest, queue `notifications`).
- Each regular type declares a flow (`types/flow.ts`: `step.app`, `step.channel`, `step.parallel`, `step.delay`, `step.forEachRecipient`, `waitForArrival`, `onlyIf`). One workflow, `NotificationFlowWorkflow`, walks any flow (`workflows/flow-runner.ts`); no type has workflow code of its own. A step that sent nothing moves on at once; a step that sent waits its time for proof of arrival, and the flow ends as soon as anyone is reached. Channels and recipients not tried are recorded `SKIPPED` / `not_needed`.
- An alert about a student goes to its guardians in a fixed order (`RecipientResolver.guardiansOfStudent`): a guardian who is active staff of the institute, then the primary contact, then the others by earliest link. The app step (in-app copy and push) goes to all of them and waits 30 minutes; then WhatsApp (15 minutes) and SMS (5 minutes) go to the first guardian, and to the second only when the first was not reached. Email is not part of a guardian's flow.
- Proof of arrival: a delivery report from the WhatsApp or SMS provider, the recipient reading or archiving the in-app copy, or the device acknowledging the push (`acknowledgeNotificationDelivery`; the web service worker relays it to an open page). Each is signalled to the flow's workflow, whose id is stored as `flow_id` on the in-app row and on every delivery row. The workflow input holds user ids only.
- A digest summary runs the same flow for its one recipient; it has no fallback to another guardian.
- A critical type (account security, billing) never waits for arrival: its channels go out at once. Reading or acknowledging an alert in the app, which a stolen session could do, therefore cannot stop the email about it (a unit test refuses a critical type whose flow has a wait or a delay).
- Codes and passwords are sent inline by `dispatchSecret` and stored nowhere: no in-app row, no Temporal input, and the text is never logged. Each secret type (`types/secret.types.ts`) names its channels, and a channel the event gives an address for is sent to that address only: `EMAIL_VERIFICATION` by email to the address being verified, `IMPERSONATION_OTP` by SMS to the named number and by email, `USER_WELCOME` by email and SMS, `SIGN_IN_CODE` on WhatsApp to the mobile number being signed in with and by email to the address the event names (a null address skips the email; it is never looked up by user id). A secret type is critical (no quiet hours) and is never deferred: a full or slowed sender skips it. On WhatsApp it is an authentication template (`SECRET_WHATSAPP_TEMPLATES` in `delivery/whatsapp/whatsapp-templates.ts`): the provider writes its text and a button that copies the code.
- `notification_deliveries` is append-only: each attempt, report and hold adds a row. A message held by quiet hours, a full sender, the rate limit or an open breaker writes one `DEFERRED` row (`skip_reason` `quiet_hours`, `sender_cap`, `rate_limited` or `provider_paused`) however often the flow retries it. A WhatsApp read report adds a `READ` row, preceded by a `DELIVERED` row when no delivery report came first; a message gets one `DELIVERED` row and one arrival signal whichever report brings it.
- Institutes read their own log through `notificationDeliveryLog` (`apps/api-gateway/src/institute/notification-delivery/`, ability `read NotificationDelivery`): one entry per message and recipient, grouped by the in-app notification, else the flow, else the provider's message id. Each channel shows `READ` or `DELIVERED` when any row says so, else the latest row's status, with `DEFERRED` shown as `WAITING`. Modules and critical types come from `NOTIFICATION_MODULE_OF` and `CRITICAL_NOTIFICATION_TYPES` in `@roviq/common-types`. The log never returns addresses, provider message ids, sender ids or flow ids. Platform support reads raw rows through `adminNotificationDeliveries`.
- The delivery canary (ROV-329) checks the whole path: a Temporal schedule starts `DeliveryCanaryWorkflow` at the times of its timetable (calendar entries in its time zone; by default every 15 minutes from 06:30 to 09:45 and hourly from 10:00 to 15:00 India time, Monday to Saturday), which emits `NOTIFICATION.canary.requested` per configured channel; `CanaryListener` sends a `DELIVERY_CANARY` message (module `PLATFORM`, platform audience, no in-app row) through `ChannelSender` to a fixed address. Each SENT moves the gauge `notification_canary_last_success`; the gauge `notification_canary_expected_since`, computed from the same timetable, is the start of the second-latest run due, and the alert fires when the last success is older than it, so it never fires in the gaps between windows. On WhatsApp it sends one message per configured template category (`NOTIFICATION_CANARY_WHATSAPP_CATEGORIES`), each started 7 seconds after the one before so the per-person gap does not hold it, and the provider's delivery report for a canary moves `notification_canary_last_delivered` for its category; `CanarySelfTest` asks for a WhatsApp canary when a sender's templates are synced and when a canary template is approved. Settings: `docs/deployment.md` → "Delivery canary and alerts".
- Account and number events (ROV-334): the webhook routes each change by its field (`delivery/whatsapp/webhook-fields.ts`); a field without a handler is counted and its value not read. An event about an account with a live sender is kept once in `messaging_account_events` and applied in the same transaction (`MessagingAccountRepository.record`): a restriction of sending blocks every sender of the account and opens their breakers, a number's quality and the provider's daily limit are stored on it, and the end of a restriction activates nothing. The row says whether it is about one number (`about_number`) and which sender that is (`sender_id`); an institute reads the rows about its own sender and about its account as a whole. A sender sends up to the lower of `daily_cap` and the provider's limit (`effectiveDailyCap`). A person's choice about marketing messages is a row of scope `MARKETING` in `messaging_opt_outs`, read only for a template approved as marketing. What alerts is counted by `notification_account_events_recent`.
- Unconfirmed deliveries (#689): a WhatsApp `SENT` row with a provider message id and no later `DELIVERED`, `READ` or `FAILED` row of the same sender and message counts as unconfirmed 2 minutes after the send for an authentication template and 15 minutes otherwise (`UNCONFIRMED_*` in `@roviq/common-types`), for 24 hours. It is a reading, not a status: the gauge `notification_unconfirmed_recent` and the admin Monitoring page (`AdminMessagingSender.deliveryHealth`) count it from the rows. `UnconfirmedDeliveryWatch` (`delivery/whatsapp/unconfirmed-delivery-watch.ts`) reads it every minute and emits `NOTIFICATION.messaging_deliveries.unconfirmed` per sender and category; `MessagingSenderListener` sends `MESSAGING_DELIVERIES_UNCONFIRMED` (critical, e-mail and in the app) to the platform users who manage senders, once per sender, category and day by its dedupe key. A provider failure code outside the table is stored with its number (`WA_REJECTED_131049`).
- Sender usage alerts (ROV-331): after each `SENT` row of a WhatsApp sender, and when a full sender refuses a message, `SenderUsageAlerts` (`delivery/whatsapp/sender-usage-alerts.ts`) counts its last 24 hours beside the send, which neither waits for it nor fails with it: one check per sender at a time in an instance, with a statement timeout, and no counting once 100% is recorded for the day. The highest of 50, 60, 70, 80, 90 and 100% of the lower of `daily_cap` and the provider's limit, and for the platform's sender of one institute's `institute_daily_cap`, that is not in `messaging_sender_usage_alerts` for the calendar day in India emits `NOTIFICATION.messaging_sender.usage_reached`; a check only reads, so a lost event is emitted again by the next one. `MessagingSenderListener` records the level and the lower ones, and then sends `MESSAGING_SENDER_USAGE` (module `PLATFORM`, critical) by email and in the app to the active platform users whose role may `manage MessagingSender`. The dedupe key is the level, so a repeated event alerts once and a redelivery after a failed dispatch still sends; an event below a recorded level is dropped.
- A deleted reseller (ROV-294): `AdminResellerRepository.delete` reads, in the transaction that moves the institutes to the built-in reseller, the active holders of each one's seeded `institute_admin` role, and after the commit the gateway emits `NOTIFICATION.reseller.deleted` once per institute that has any. `ResellerListener` reads each membership again as that institute and sends `RESELLER_DELETED` (module `INSTITUTE`, email and push at once, not critical, so the institute's channel defaults apply). The dedupe key is the deletion (reseller and time) and the institute, so a repeated event tells nobody twice. An event that never reaches NATS is not emitted again.
- The gateway serves the inbox API and the live feed from `apps/api-gateway/src/notification-inbox/`.
- The web app shows them in the bell, `apps/web/src/components/notifications/`.
- Per-institute channel choices live in `institute_notification_configs`.

## File storage

Every stored file is a row in `files` plus an object in S3-compatible storage. Domain tables
reference `files.id`; no table stores a URL. Design and remaining work: Linear ROV-210.

| Topic                 | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buckets               | Two, split by visibility: `S3_BUCKET_PRIVATE` and `S3_BUCKET_PUBLIC`. Owners are key prefixes (`institutes/{tenantId}/{purpose}/{fileId}.{ext}`), never separate buckets.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Tenant isolation      | RLS on `files` (`filePolicies`). Nobody gets storage credentials; the gateway signs a URL for one exact key after reading the row under RLS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| What a purpose allows | `FILE_PURPOSE_POLICY` in `@roviq/common-types`: allowed types, size limit, visibility, sensitivity, and the abilities needed to upload and to download. Adding a file feature starts with a new `FilePurpose`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Upload                | `requestFileUpload` inserts a `PENDING` row and returns a presigned PUT (5 minutes). Content type and exact size are signed, so storage itself rejects a different body. The browser uploads straight to storage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Attach                | The mutation that owns the record takes `fileIds`. Its service calls `FileService.verifyUploads`, which copies the upload from its `pending/…` key (always in the private bucket) to the key it is served from and checks that copy (size, leading bytes). No upload URL exists for the served key, so a verified file cannot be overwritten. Then its repository calls `markFilesReady(tx, …)` inside the transaction that saves the record. A file is `READY` only together with that record.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Download              | GraphQL returns `FileRef { id name contentType sizeBytes url }`. `url` is signed when the response is built (10 minutes) and is null for sensitive purposes, which use the `fileDownloadUrl` mutation instead (60 seconds, audited like every mutation). `fileDownloadUrl` checks the ability against the record the file is attached to (for example the leave), not only the subject type.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Images                | An uploaded JPEG, PNG or WebP is never stored as sent. `ImageProcessor` (sharp) checks the real format and a 50-megapixel limit, decodes the upload once, turns the picture upright, drops all metadata (GPS included) and writes three WebP sizes: `SM` 128 px, `MD` 512 px and `FULL` (per purpose, `FILE_PURPOSE_POLICY[…].image`). Keys are `…/{fileId}/sm.webp` etc. The row keeps `width`, `height`, `variants` and a tiny blurred `placeholder`; `size_bytes` is the sum of the stored sizes. At most two images are processed at once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Image links           | `FileRef.url(variant: SM \| MD \| FULL)`. Links live 10 minutes. A purpose may opt in to cacheable thumbnails (`image.cacheableThumbnails`, for avatars and similar): its `SM` and `MD` links are then signed at the start of a 6-hour window and live 12 hours, so every request in a window gets the same URL and browsers cache it. The cost is that a leaked thumbnail link works for up to 12 hours, so scans of documents never opt in. Private objects carry `Cache-Control: private, max-age=43200, immutable`; public ones `public, max-age=31536000, immutable`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Browser side          | `prepareImage` scales a picked image down to 2560 px and re-encodes it before upload (a 16.6 MB photo left the browser as 611 KB in testing), so users may pick photos up to 50 MB. `<FileUpload crop="square">` adds a crop step. `<StoredImage>` shows the placeholder first and keeps the image's shape.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Files about a person  | A purpose with `owner: 'USER'` (today `PROFILE_PHOTO`) is uploaded about a person: `subject_user_id` is set, the key is `users/{userId}/{purpose}/…`, and `tenant_id` is null while the upload is pending. `requestFileUpload` needs `subjectUserId` and refuses a user who is not a member of the caller's institute. A person has two pictures (ROV-292). The institute's picture is set with `setStudentPhoto` / `setStaffPhoto` / `setGuardianPhoto` (ability `update` on that record): it is stored on `tenant_user_profiles.profile_image_file_id`, and attaching it sets the file's `tenant_id`, so from then on RLS shows the file to that institute only. The account picture is set with `setMyProfilePhoto`: it is stored on `user_profiles.profile_image_file_id`, the file stays without an institute, and the platform and reseller portals show it. The replaced file is deleted in the same transaction. Models expose either one as `profileImage: FileRef`, loaded in one query per request by `FileLoaders`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Files of a reseller   | A purpose with `owner: 'RESELLER'` (`RESELLER_LOGO`, `RESELLER_FAVICON`) belongs to the reseller: `reseller_id` is set, the key is `resellers/{resellerId}/{purpose}/…`, and it is uploaded through `resellerRequestFileUpload` from the reseller portal only. Both are public, so their links are stable and need no signature. `FileRepository` runs as the caller's role in either scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Institute branding    | `institute_branding.logo_file_id`, `favicon_file_id` and `cover_image_file_id` point at `files` (purposes `INSTITUTE_LOGO`, `INSTITUTE_FAVICON`, `INSTITUTE_COVER`: public, owned by the institute, uploaded with the `update_branding` ability). `updateInstituteBranding` takes the file ids: leave one out to keep the image, send null to remove it, send an id to replace it. The new file becomes READY and the replaced one is deleted in the same transaction as the branding row. `InstituteBrandingModel` exposes them as `logo`, `favicon` and `coverImage` (`FileRef`). The institute picker at login shows the logo: `instituteLogoUrl` on a membership is the public link of the 512 px size. `institutes.logo_url` no longer exists. `institute_group_branding` has `logo_file_id` and `favicon_file_id` for the same purposes; nothing reads or writes them yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Sensitive files       | A purpose with `sensitive: true` (today `USER_DOCUMENT` and `APPLICATION_DOCUMENT`, scans of identity and academic documents) never carries a link in a list: `FileRef.url` is null. Each download asks for a 60-second link through a mutation, so it is audited with the file id: `fileDownloadUrl` in the institute portal, `adminUserDocumentDownloadUrl` in the platform portal. `fileDownloadUrl` checks the record behind the file: for a user document, a student of this institute whom the caller may read, plus the Aadhaar field rule for an Aadhaar scan. It is the one mutation besides `endImpersonation` that a view-only impersonation session may call, because it changes nothing. A document's pages are rows in `user_document_files` (ordered, one file per page, tenant RLS); attaching a page makes its file the institute's (`files.tenant_id`), so another institute of the same person sees neither the document nor the scan. `deleteStudentDocument` removes a student document with the same checks as upload plus the read and Aadhaar rules of the list (any miss answers `STUDENT_NOT_FOUND`): in one transaction the document and its pages are soft-deleted and their files marked DELETED, so they enter the 30-day grace period and are then purged from storage by the sweeper. Documents of an admission application work the same way with institute-owned files: `addApplicationDocument` / `removeApplicationDocument` / `listApplicationDocuments`, pages in `application_document_files` (tenant RLS), download allowed only when the caller may read that application, and no changes once the application is ENROLLED, REJECTED, WITHDRAWN or EXPIRED (`APPLICATION_CLOSED`). |
| Files in workflows    | A Temporal activity has no request, so it uses `WorkflowFileStore` (`files/workflow-file-store.ts`): `read(tenantId, fileId, purpose)` and `put({ tenantId, fileId, … })`, both running as that institute under RLS. The workflow chooses the id of a file it writes (`uuid4()` from `@temporalio/workflow`), so a retried activity overwrites the same file instead of adding one. A file that is the input of a workflow, not part of a record, is made READY with `FileService.claimUploads` before the workflow starts (bulk student import: `BULK_IMPORT_CSV` in, `BULK_IMPORT_REPORT` out).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Delete                | `markFilesDeleted(tx, …)` in the same transaction that detaches the file. The row and objects stay for a 30-day grace period, then the file sweeper removes them (see "File sweeper" below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Client library        | `@roviq/storage` wraps `@aws-sdk/client-s3`. Application code never calls S3 directly and uses nothing provider-specific; `pnpm storage:check` tests a provider against what the app relies on. `FakeStorageClient` is the in-memory version for unit tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Status flow: `PENDING` → `READY` → `DELETED`, `PENDING` → `REJECTED` when verification fails, or
`PENDING` → `QUARANTINED` when the malware scan finds a threat (`FILE_STATE_MACHINE`).

Storage quota (ROV-302): `requestFileUpload` refuses an institute-owned upload with
`STORAGE_QUOTA_EXCEEDED` when the institute's `READY` bytes, plus the declared size of its
uploads still `PENDING`, plus the new file would pass `maxStorageMb` of its plan
(`EntitlementService.storageLimitBytes`: no limit when EE is off or the plan says `null`,
`DEFAULT_ENTITLEMENTS` when EE is on and the institute has no subscription). Files about
a person (documents, photos; `tenant_id` null) count for every institute that person is a
member of, in full for each, and their upload is refused the same way. Reseller files are not
counted; files the server writes are counted but never refused. Usage is one
indexed `SUM` per upload request, not a cache. `storageUsage` (institute) and
`adminTenantAnalytics.storageUsedBytes` (platform) show the same `READY` sum.

Malware scan (ROV-303): a file that is not an image is read from its pending key and sent to the
`FileScanner` before it is copied to the key it is served from, so nothing unscanned ever sits
there. An infected file becomes `QUARANTINED`: its bytes are deleted, the row is kept (the
sweeper never removes it), and a `FILE.quarantined` event plus a `quarantineFile` audit entry
name the uploader. Without a verdict the request fails with `FILE_SCAN_UNAVAILABLE` and the
file stays `PENDING`. Images are not scanned because only their re-encoded sizes are stored;
files the server writes itself are not scanned. Scanners: `ClamavFileScanner` (clamd `INSTREAM`
over TCP), `EicarFileScanner` outside production, and `DisabledFileScanner`, which is what
production uses until ClamAV is turned on (`docs/deployment.md` → "Malware scanning
of uploads").

### File sweeper

An hourly Temporal job (ROV-300) removes files nobody needs any more, across every institute.
Code: `files/file-sweeper.ts`, queries in `files/file-purge.repository.ts`, workflow in
`files/workflows/`. Only `roviq_admin` may delete a `files` row, so every query runs as that role.

What is removed, and when:

| File                             | Removed after                                                                           | Objects deleted                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `PENDING` upload nobody attached | 24 hours from `created_at`                                                              | `pending/{key}` (private bucket), the key and its three image sizes |
| `REJECTED` upload                | 24 hours from `updated_at`                                                              | same as `PENDING`                                                   |
| `DELETED` file                   | 30 days from `deleted_at` (the grace period; a file can be restored by hand until then) | the key and its three image sizes in its own bucket                 |

Rules:

- Objects first, the row last. A missing object counts as deleted. When storage fails, the row stays
  and the next run tries again.
- A stale `PENDING` upload is first set to `REJECTED`, so a form submitted during the sweep cannot
  attach a file whose object is going. If it was attached first, it is left alone.
- A file that any record still points at is never purged, whatever its status says. The records
  are: a live link row (`leave_files`, `user_document_files`, `application_document_files`), a
  branding column (`institute_branding`, `institute_group_branding`), a profile's photo
  (`user_profiles.profile_image_file_id`, `tenant_user_profiles.profile_image_file_id`), a
  reseller's logo or favicon, and a live staff
  qualification's certificate. Such a file is counted as skipped and its pointer is left as it is.
  Already-deleted link rows are removed with the file; a soft-deleted qualification's pointer is
  set to null when its certificate goes.
- Each run first retires `READY` files that are no longer needed, which marks them `DELETED` and
  starts their grace period. Every `FilePurpose` has a rule in `FILE_RETIREMENT`:
  - `TIMED` (`BULK_IMPORT_CSV`, `BULK_IMPORT_REPORT`): 30 days after it was written.
  - `REFERENCED` (all others): once no record has pointed at it for 24 hours. This is a safety net
    for a code path that dropped a file without marking it deleted.
- A run handles at most 100 files per kind per query and 20 batches per kind; the rest waits for
  the next hour. One log line per run gives the counts. Metric: `file_sweeper_files_total`.

Schedule: `file-sweeper-hourly` (every hour, overlap `SKIP`, catch-up window 1 hour), workflow
`fileSweeper` on task queue `file-maintenance`, one activity `sweepFiles` (10-minute timeout,
3 attempts). A gateway with `FILE_SWEEPER_WORKER_ENABLED=true` runs the worker and creates the
schedule at start if Temporal does not have it.

`FileService.purge(fileIds)` removes files at once, whatever their age, for server workflows such
as a data erasure request. It refuses a file that any record still points at (`inUse`) and reports unknown ids
(`missing`). It must never be reachable from a resolver with ids a user typed.

Frontend: `<FileUpload>` and `useFileUpload()` in `apps/web/src/components/file-upload/`.

## Admission offer deadlines

An application in `OFFER_MADE` carries `offer_expires_at`: the last millisecond of the day the
staff member chose, in the institute's timezone (`endOfInstituteDay`). An offer without one never
expires.

- **Making and moving**: `updateApplication` with `OFFER_MADE` requires `offerAcceptBy`
  (`YYYY-MM-DD`, today to `MAX_OFFER_VALIDITY_DAYS` ahead); `extendApplicationOffer` moves the
  deadline of an offer that is still open. A date that is not allowed answers
  `OFFER_DEADLINE_INVALID`.
- **Accepting**: refused with `OFFER_EXPIRED` once the deadline has passed. The `UPDATE` carries
  the deadline too, so an accept and the job cannot both win.
- **Expiring**: the job is the only writer of `EXPIRED`. It reads the ids of institutes with an
  overdue offer as `roviq_admin`, updates each institute's rows as `roviq_app`, and emits
  `APPLICATION.status_changed` per application. One institute's failed update does not stop the
  others; the activity then fails and is retried. A failed event is logged and stops nothing: the
  row is already `EXPIRED`, so a retry would not find it.
- **Reading**: `ApplicationModel.offerAcceptBy` is the deadline's day in the institute's timezone
  (`YYYY-MM-DD`), the institute read once per request. Screens show this day, never
  `offerExpiresAt` in the browser's timezone.

Schedule: `admission-offer-expiry` (every 15 minutes, overlap `SKIP`, catch-up window 15 minutes),
workflow `expireAdmissionOffers` on task queue `student-admission`, one activity `expireOffers`
(5-minute timeout, 3 attempts). The student admission worker runs it and keeps the schedule at the
current spec. Code: `institute/admission/offer-expiry.ts`, `offer-expiry.repository.ts` and
`workflows/offer-expiry.*`; every workflow of that worker is exported from
`workflows/admission.workflows.ts`.

## Date & timezone contract

| Layer                       | Format                                                                                            | Notes                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| PostgreSQL storage          | `date` (YYYY-MM-DD) / `timestamptz` (RFC 3339 UTC)                                                | Drizzle maps `date` ↔ `string`, `timestamp` ↔ `Date`        |
| GraphQL wire                | `DateOnly` scalar (YYYY-MM-DD) / `DateTime` scalar (RFC 3339)                                     | `graphql-scalars` `GraphQLLocalDate` / `GraphQLDateTimeISO` |
| Frontend display            | Indian locale (DD/MM/YYYY) via `useFormatDate()` from `@roviq/i18n`                               | Never format in resolvers or services                       |
| Institute-timezone calendar | `getInstituteToday(institute)` from `apps/api-gateway/src/common/timezone` (API-gateway-internal) | Falls back to `Asia/Kolkata`                                |

**The DD/MM footgun**: India displays DD/MM/YYYY. ISO stores YYYY-MM-DD. These must never be confused — store ISO, parse ISO, display via hook. A display string must never be re-parsed as a date.

## Audit log

**Platform and reseller actions on an institute (ROV-311).** Such an action is audited in the
platform or reseller scope with `tenant_id` NULL. So that the institute can see it,
`audit_logs.subject_tenant_id` names the institute the action was about, and the
`audit_app_read` policy lets an institute read its own rows and the rows that name it. The
resolver says which argument holds the institute id with `@AuditInstitute('id')` (or
`'input.tenantId'`); a mutation whose arguments do not hold it (a download by file id) calls
`markAuditInstitute(req, id)`. The institute's audit screen marks these rows "Roviq platform" or
"Reseller"; of such a row it gets the actor, the action and the stated reason, not the IP
address, browser, raw arguments or error text. The institute is named from the arguments only
when the action succeeded (a platform admin excepted, who may act on any institute), and a
trigger clears the subject of a reseller row that names an institute of another reseller. A new platform or
reseller mutation that acts on one institute needs the decorator, or the institute will not see
it.
