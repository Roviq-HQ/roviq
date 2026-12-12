# Testing

## Setup

Tests use Vitest 5 integrated with NX via `@nx/vitest` plugin. Each project with a `vitest.config.ts` automatically gets a `test` target. E2E projects under `e2e/` get an `e2e` target.

## What is tested where

- **Local staging** and the rehearsal of a deploy: migrations, upgrades, restores and load. Nothing is tried first on the live system.
- **The sandbox institute** on the live system: new features, real WhatsApp, SMS and e-mail messages, and the real mobile build (`docs/deployment.md` → "Sandbox institute"). Its messages reach only allow-listed addresses, it is never billed, and `--reset` starts it clean.
- **The demo institute** is for app store review and sales demos only; nobody experiments on it.

## Commands

```bash
# Unit tests (no DB, mocked)
pnpm test:unit                    # vitest: unit-node + unit-dom projects
pnpm test                         # nx run-many -t test (unit + integration, NX-cached)
nx run api-gateway:test           # single project
nx affected -t test               # only changed projects

# Integration tests (real PostgreSQL, roviq_test DB on port 5434)
pnpm test:int                     # vitest --project integration
                                  # starts dev Postgres/Redis/NATS itself if they are stopped (scripts/int-infra.ts)

# E2E tests (requires Docker stack: pnpm e2e:up)
pnpm e2e:up                       # start the Docker e2e stack (stays running); re-seeds every time.
                                  # The backend is a fixed build with no watcher: run it again after a
                                  # backend change (about 45 s; 16 s when the backend is unchanged).
                                  # test:e2e:api and ci:check run it themselves.
pnpm test:e2e:api                 # Vitest GraphQL tests against api-gateway:3004. All new E2E API tests go here.
pnpm test:e2e:ui                  # Playwright UI tests across 3 portals plus cross-portal

# Security mutation run (slow; not in the gate; see "Security mutation run")
pnpm test:security-mutations      # weaken one security rule at a time, require a test to fail

# Full pipeline
pnpm test:all                     # unit + int + e2e:api + e2e:ui
pnpm ci:check                     # the full gate: lint/typecheck/test/e2e; on push where roviq.gate is full (see "CI and pre-push")
pnpm ci:light                     # the light check: lint + static checks; on push everywhere else
pnpm check:static                 # every static check, as the gate and the CI lint job run them
pnpm ci:queue                     # whether a gate is running on this machine, and whose
pnpm check:migration-chain        # each migration's parent is the one before it (no fork after a rebase)
pnpm check:migration-statements   # no migration statement breaks the one migration transaction (docs/deployment.md)
pnpm check:audit                  # no unlisted high/critical advisory in production dependencies (docs/dependency-updates.md)
pnpm check:unused                 # no installed package that nothing uses, none used but not listed (docs/dependency-updates.md)

# Coverage
pnpm test:coverage                # unit-node + unit-dom with v8 coverage

# Teardown
pnpm e2e:down                     # stop Docker E2E containers (keeps volumes and .e2e/ build cache)
pnpm e2e:nuke                     # also wipe volumes and .e2e/

# Watch mode (single project)
nx run api-gateway:test --watch
```

## Signing in with a code

The development stack (`.env`, from `.env.example`) and the e2e stack (`docker/compose.e2e.yaml`) set `SIGN_IN_TEST_CODE`, so every sign-in code request gets the code `SEED_SIGN_IN_CODE`. No message has to be read. The demo seed gives three accounts a number (`SEED_PHONES` and `SEED_ADMIN_PHONE` in `libs/database/src/seed/fixtures.ts`, re-exported by `e2e/shared/seed-fixtures.ts`):

| Number                | Opens                        | Shows                        |
| --------------------- | ---------------------------- | ---------------------------- |
| `SEED_PHONES.TEACHER` | the teacher                  | straight into the institute  |
| `SEED_PHONES.FAMILY`  | the guardian and the student | the "who is signing in" step |
| `SEED_ADMIN_PHONE`    | the institute admin          | the institute picker         |

Call `requestSignInCode(mobileNumber)`, then `verifySignInCode(requestId, code)` with the seed code; a second request for one number waits 30 seconds. Example: `e2e/api-gateway-e2e/src/sign-in-code.api-e2e.spec.ts`. Outside development and test the variable is refused (`docs/auth.md` → "Institute Portal: a code on WhatsApp").

## JetStream transport integration tests

Run `NATS_TEST_URL=nats://localhost:<test-port> pnpm nx run nats-jetstream:test:nats` against an isolated NATS server with JetStream enabled. The target always executes against the broker (no Nx result caching), needs no database, and runs the transport and stream-configuration suites. The same files are included in `pnpm test:int` in CI.

The transport suite exercises the actual NestJS JetStream publisher and pull workers: payload/header/context propagation, ACK removal, NAK redelivery, terminal DLQ routing, malformed JSON recovery, durable reconnects, bounded pulls/concurrency, shared workers, ordered/concurrent publishing, and broker payload limits. The stream suite checks every current `STREAMS` entry, including NOTIFICATION's interest retention and DLQ's limits retention, plus idempotency without losing stored messages.

Tests create UUID-prefixed streams/consumers and remove them after use. DLQ entries are purged only for each test's unique subject; an initially absent DLQ stream is removed once empty. The suite rejects an existing application DLQ consumer before publishing failures, so do not point it at an active app's broker. Start the `nats-test` infrastructure through Tilt and set `NATS_TEST_URL` to that broker. The default is `nats://localhost:4224`; application integration tests retain `NATS_URL` on port 4222. Integration setup prepares both brokers, and CI starts them separately so application DLQ consumers cannot receive transport-test failures.

Current header behavior differs from the original ROV-18 wrappers: missing tenant headers yield `undefined` on `JetStreamContext` and `null` in request context; missing correlation headers stay empty on `JetStreamContext`, while request context gets a generated UUID. Explicit headers override ambient context. Oversized messages are rejected according to the broker's advertised `max_payload`; a large message within that limit must round-trip.

## CI and pre-push

The local gate health-checks long-running infrastructure first, then waits for the seed container to exit successfully. It starts the API and notification service in that order without restarting their completed setup dependencies. Standalone setup containers use their exit status rather than `compose up --wait`, which expects a running or healthy service when no dependent is selected.

- `pnpm test:e2e:api` routes through the cacheable Nx target `api-gateway-e2e:test-e2e`; `pnpm test:e2e:ui` through `web-e2e-suite:e2e` (single invocation, single cache hash) covering web-admin-e2e, web-institute-e2e, web-reseller-e2e plus cross-portal.
- The UI target's cache inputs (`e2eFrontend`) include `e2eStack`: gateway, notification-service, `libs`, `ee`, migrations, seed scripts and the e2e Docker files, so a run of the target never replays a pass from before a backend change.
- **Which check runs on `git push` is a setting of the machine** (`.husky/pre-push`). With `git config roviq.gate full` the push runs the full gate, `pnpm ci:check`. Without it the push runs the light check, `pnpm ci:light`, and CI runs the suites on the pull request. Bypass either: `SKIP_PREPUSH=1 git push` or `git push --no-verify`.
- `pnpm ci:light` — Biome, then the static checks that need no Docker (`scripts/ci-static-checks.sh --light`), one process at a time. It takes under a minute and peaks at about 1.5 GB of memory. For comparison, measured on eight CPU threads: the unit suite peaks at about 3.6 GB and a build of every project at about 6.5 GB, before the e2e stack's containers and the Playwright browsers the full gate adds.
- `pnpm ci:check` — the full gate. Runs lint, the type-check and a build of the affected projects, unit, integration, e2e and the static checks in parallel, using `nx affected` against `origin/main`. It waits while another checkout's gate runs (`pnpm ci:queue`), fails within seconds on a conflict with `origin/main` or a forked migration chain, and picks the slow suites from the changed paths: integration and e2e API for backend and shared paths, Playwright for web and shared paths. Rules for pushing: `docs/working-method.md` → "Pushing".
- `pnpm check:static` (`scripts/ci-static-checks.sh`) is the one list of static checks. The full gate, the light check and the CI `lint` job all run it; a new `check:*` script is added there and nowhere else.
- CI runs **six blocking jobs** on a pull request and on a push to `main`: `lint` (Biome and `pnpm check:static`), `typecheck`, `test` (each affected project's own `test` target, the full unit suite, integration), `build`, `e2e-api` (Docker stack + Vitest E2E) and `e2e-ui` (Docker stack + Playwright). The jobs take no repository secrets, so a pull request from a fork runs them all.
- **CI does not repeat a full gate.** GitHub cannot see which machine pushed, only the login, so the repository variable `LOCAL_GATE_ACTORS` is a JSON array of the logins that push from a machine with the full gate. A push by one of them, or a pull request both written and pushed by them, skips every job; a skipped job counts as passed. A manual run (`gh workflow run CI --ref <branch>`) always runs. Someone on that list who pushes with `--no-verify`, or from a machine without the full gate, gets no check at all.
- **`main` accepts a pull request only when the six jobs passed or were skipped** (required status checks in the branch protection).

- The `e2e-ui` job pins `ubuntu-24.04` because Playwright 1.59.1 supports Ubuntu 22.04/24.04, while `ubuntu-latest` can select unsupported Ubuntu 26.04. Recheck OS support when upgrading Playwright before changing this runner.
- Both e2e jobs start the stack with `pnpm e2e:up` (the same command as local) and restore `.e2e/nx/cache` and `.e2e/nx/workspace-data` via `actions/cache` (Nx ignores the cache folder without its index in `workspace-data`), so the api-gateway and notification-service builds are cache hits on most runs.
- After `pnpm e2e:up`, CI runs the Nx targets directly (`api-gateway-e2e:test-e2e`, `web-e2e-suite:e2e`). `pnpm test:e2e:api` / `pnpm test:e2e:ui` are for local use: they start and re-seed the stack first, which CI has already done.
- The UI job starts the stack in the background and installs Playwright browsers and runs codegen meanwhile; `Wait for E2E stack` prints the start-up log and fails the job if start-up failed.
- Playwright uses its default worker count everywhere (half the logical cores: 2 on a 4-vCPU GitHub runner). Tests must stay safe under `fullyParallel`.

## Security invariants

The auth invariants from Auth PRD v3.0 Section 21 (ROV-102). Where the database can enforce an invariant, it does, through a constraint, trigger, policy or GRANT, so a buggy or new code path cannot skip it. The application checks the same rules first to return a clear error. Where the rule lives outside PostgreSQL (an HTTP response, a code or ticket held in Redis), it is tested through the running API.

A test counts only if it attempts the forbidden action and expects a refusal. A test that writes a row and reads it back proves nothing and does not belong here.

`DB` = `libs/database/src/__tests__/auth-invariants-db.integration.spec.ts` (rules enforced in the database), `RLS` = `libs/database/src/__tests__/security-invariants.integration.spec.ts`, `E2E` = `e2e/api-gateway-e2e/src/security-invariants.api-e2e.spec.ts`.

| #   | Invariant                                                                                                                                                                                                                                                                               | Enforced by                                                                                              | Proven by                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `roviq_pooler` cannot query without `SET LOCAL ROLE`                                                                                                                                                                                                                                    | GRANTs                                                                                                   | RLS 1                                                                                                                          |
| 2   | `roviq_app` cannot read `platform_memberships`                                                                                                                                                                                                                                          | GRANTs                                                                                                   | RLS 2                                                                                                                          |
| 3   | `roviq_app` cannot read `reseller_memberships`                                                                                                                                                                                                                                          | GRANTs                                                                                                   | RLS 3                                                                                                                          |
| 4   | `roviq_reseller` cannot read another reseller's institutes                                                                                                                                                                                                                              | RLS                                                                                                      | RLS 4                                                                                                                          |
| 5   | `roviq_reseller` cannot write to tenant tables                                                                                                                                                                                                                                          | GRANTs                                                                                                   | RLS 5                                                                                                                          |
| 6   | `roviq_admin` sees all data                                                                                                                                                                                                                                                             | RLS                                                                                                      | RLS 6                                                                                                                          |
| 7   | An impersonation token cannot be refreshed                                                                                                                                                                                                                                              | `chk_refresh_token_membership_scope`; refresh tokens only for a live membership (`refresh_tokens_guard`) | DB; E2E 7, 8                                                                                                                   |
| 8   | An ended impersonation session stays ended                                                                                                                                                                                                                                              | `impersonation_sessions_guard`; only `roviq_admin` writes sessions                                       | DB; E2E 8                                                                                                                      |
| 9   | Reseller suspension revokes every staff session                                                                                                                                                                                                                                         | `resellers_revoke_sessions` trigger                                                                      | DB; `reseller-suspension.integration.spec.ts`                                                                                  |
| 10  | Reseller suspension ends staff impersonations                                                                                                                                                                                                                                           | `resellers_revoke_sessions` trigger                                                                      | DB; `reseller-suspension.integration.spec.ts`                                                                                  |
| 11  | A password change revokes every session                                                                                                                                                                                                                                                 | `users_revoke_sessions_on_password_change` trigger                                                       | DB; `password-change.api-e2e.spec.ts`                                                                                          |
| 12  | A wrong portal is indistinguishable from a wrong password                                                                                                                                                                                                                               | application                                                                                              | E2E 12                                                                                                                         |
| 13  | Cross-tenant data isolation                                                                                                                                                                                                                                                             | RLS                                                                                                      | RLS 13                                                                                                                         |
| 14  | A one-time impersonation code cannot be reused                                                                                                                                                                                                                                          | Redis `GETDEL`                                                                                           | E2E 14                                                                                                                         |
| 15  | Intra-institute impersonation respects the role hierarchy                                                                                                                                                                                                                               | application; the database refuses an impersonator with no membership in the institute                    | E2E 15; DB                                                                                                                     |
| 16  | Switching institute revokes the previous refresh token                                                                                                                                                                                                                                  | application; a revoked token stays revoked (`refresh_tokens_guard`)                                      | E2E 16; DB                                                                                                                     |
| 17  | A reseller cannot delete institutes                                                                                                                                                                                                                                                     | no reseller DELETE policy or GRANT; `institutes_delete_admin_only` refuses a soft delete                 | DB; E2E 17; `reseller-system-roles.spec.ts`                                                                                    |
| 18  | The system reseller cannot be suspended or deleted                                                                                                                                                                                                                                      | `resellers_protect_system` trigger, which also stops the database superuser                              | DB; E2E 18                                                                                                                     |
| 19  | A ws-ticket is single-use and expires                                                                                                                                                                                                                                                   | Redis `GETDEL` and 30-second TTL                                                                         | E2E 19; `ws-ticket.store.spec.ts`                                                                                              |
| 20  | `revokeAllOtherSessions` keeps the current session                                                                                                                                                                                                                                      | application                                                                                              | E2E 20                                                                                                                         |
| 21  | `selectInstitute` needs a valid selection token                                                                                                                                                                                                                                         | application                                                                                              | E2E 21                                                                                                                         |
| 22  | A deactivated or deleted reseller team member loses their refresh tokens and reseller impersonation sessions; a reseller cannot deactivate another reseller's member                                                                                                                    | `reseller_memberships_revoke_sessions` trigger; `reseller_membership_own` policy                         | DB ("reseller member deactivation"); `reseller-team.integration.spec.ts`                                                       |
| 23  | A reseller access token issued before a role change or deactivation is refused                                                                                                                                                                                                          | application: `ResellerAccessGuard` reads `auth:reseller-member-access:<id>`                              | `reseller-access.guard.spec.ts`; `reseller-team.integration.spec.ts`                                                           |
| 24  | A view-only impersonation session (reseller role below full admin, or platform support) cannot change anything                                                                                                                                                                          | application: `ImpersonationSessionGuard` refuses mutations and non-GET HTTP on `impersonationReadOnly`   | `impersonation-session.guard.spec.ts`; `impersonation.integration.spec.ts`                                                     |
| 25  | A reseller can edit only its own record, and only the settings columns: never `slug`, `tier`, `status`, `is_system`, `is_active`, `custom_domain` or the delete columns                                                                                                                 | `reseller_own_update` policy; column-level `UPDATE` grant to `roviq_reseller`                            | DB ("reseller self-service profile"); `reseller-settings.integration.spec.ts`                                                  |
| 26  | A reseller writes only files it owns itself: not a file of one of its institutes, not another reseller's, and it cannot hard-delete any. Only `roviq_admin` hard-deletes a file row: the file sweeper and `FileService.purge`, which never purge a file that any record still points at | `files_reseller_insert` / `files_reseller_update` policies; no DELETE grant                              | `files-rls.integration.spec.ts` ("reseller role"); `reseller-settings.integration.spec.ts`; `file-sweeper.integration.spec.ts` |

Further rules the database enforces, tested in DB:

- A refresh token is issued only to an active membership of that user (for institute scope, in that institute), and a suspended or deleted reseller gets none.
- A revoked refresh token must carry a reason and cannot be un-revoked. A token cannot be re-pointed at another user or membership, or extended.
- An impersonation session can be opened only by someone with active access of that scope to the target institute (a reseller only into its own institutes). It cannot be re-pointed or extended.
- `roviq_app` reads only the sessions in its own institute and `roviq_reseller` only those in its own institutes. Neither can write any.

Tested in `libs/database/src/__tests__/membership-insert-rule.integration.spec.ts`:

- `roviq_app` inserts a membership only for a user its own institute created (`users.origin_tenant_id`) or for an active member of that institute. `roviq_admin` is exempt.
- A membership cannot move to another user or institute, and `users.origin_tenant_id` cannot change, for any role.
- An institute stops reading a person's account tables once their membership is deleted.

Tested in `libs/database/src/__tests__/row-policies-refuse-foreign-rows.integration.spec.ts`, for every table and every policy the catalog holds:

- `roviq_app`, `roviq_reseller` and `roviq_user` cannot read, insert, change or delete a row that names another institute or reseller, and cannot turn a row of their own into one. Each table is tried on a copy in a scratch schema that carries the role's policies as the catalog defines them, so a new table is covered without a line of test code. The two policies that let a foreign row through are listed in the spec with their reason (the sign-in events an institute or reseller appends before it is known).

Tested in `libs/database/src/__tests__/app-role-write-privileges.integration.spec.ts`, each attempted as the role:

- Audit rows are inserted by the audit writer and the platform only.
- A reseller creates no institute and changes only the group of its own institutes, to a group of its own.
- An institute cannot change its own code.
- A reseller that held the `deleted_at` column would still be refused by `institutes_delete_admin_only`.

Tested in `libs/database/src/__tests__/bot-consent-schema.integration.spec.ts`, each attempted:

- `roviq_app` can neither change nor delete a consent record, and cannot store one without a privacy notice or with another institute's.
- `roviq_app` changes a stored privacy notice only to retire it, never its text. One notice per institute and language is active, and an active one has a publish time. A retired notice cannot be made active again, by any role.

Tested in `libs/database/src/__tests__/grievances.integration.spec.ts`, each attempted:

- `roviq_app` changes only the status and the answer of a grievance, never what was raised, and cannot delete one; it reads and writes its own institute's only.
- A grievance starts open, moves forward only and is frozen once answered, for every role. The reseller role reads none.

Tested in `libs/database/src/__tests__/user-identifiers.integration.spec.ts`, each attempted:

- `roviq_app` reads and writes its own institute's identity numbers only, cannot move one to another person, type or institute, and cannot delete one. It writes `value_encrypted` and cannot read it, from the table or the view. The reseller and person roles hold no privilege on the table or its view.
- For every role, a number is added only for, or moved only to, a person with a membership row in the institute; an ended membership counts. A live row has a value and a removed row has none; a key version comes with an encrypted value and not without one. Two live rows of an institute cannot hold the same Aadhaar or PAN.

Tested in `libs/database/src/__tests__/user-documents-addresses.integration.spec.ts`, each attempted:

- `roviq_app` reads its own institute's documents, pages and addresses only, also for a person of two institutes; it writes documents and pages of its own, cannot move one to another person, type, institute, document or file, and cannot delete one. The reseller and person roles hold no privilege on them or their views.
- For every role that may write one, a document or address is added only for, or moved only to, a person with a membership row in the institute; an ended membership counts. A page names a document of its own institute and not a file of another one; `same-tenant-foreign-keys.integration.spec.ts` attempts both keys, a file of none included. `user-profiles-schema.integration.spec.ts` refuses a second address of a type for an institute and person, and accepts it in another institute.

Tested in `libs/database/src/__tests__/data-retention.integration.spec.ts`, each attempted:

- A retention period outside its bounds is stored by no role.
- No role changes `closed_at` on a stored row: it is the moment an enquiry or application was closed, kept while it stays closed and empty while it is open.

Tested in `libs/database/src/__tests__/data-erasure-requests.integration.spec.ts`, each attempted:

- `roviq_app` reads and writes its own institute's erasure requests only, changes the columns of the decision and the run only, and cannot delete one. The reseller role reads none.
- A request starts pending and moves forward only, and what it erases is fixed once approved, for every role. A student has one request that is not finished; a completed one has no file left.

The E2E sections keep the numbering used when the suite was first written, which is one higher than the issue's from 16 on.

CI runs the database and session specs as the named step **Auth Security Invariants** in the `test` job, before the full integration suite. The E2E spec runs in the `e2e-api` job.

## Two-institute response scan

`e2e/api-gateway-e2e/src/two-institute.api-e2e.spec.ts` calls every field of `Query`, and every field of `Mutation` that takes an id, and looks in each whole response for an id that belongs to an institute the caller has nothing to do with. The operations come from the running gateway by introspection, so a new one is covered the day it is added.

- **Callers**: the admin of an institute created for the run, the seeded admin, teacher, student and guardian of the first institute, the seeded reseller, and a reseller created for the run that owns no institute.
- **Forbidden ids**: read with the superuser connection (read-only): the institute id, the primary key of every row that carries its `tenant_id`, and the users whose only memberships are in it. For a reseller: its own id, team, roles and plans.
- **An id of no row** is a random id in the UUIDv7 form the database generates, so an input that checks the version does not turn it away.

### Queries

- **Two calls per query**: one with the caller's own ids in the required id arguments, one with another institute's ids in every id argument. Each selects every scalar three levels deep. A nested field the caller may not read is left out and the query is asked again.
- **A query fails** when a response holds a forbidden id, or when the generated call is refused as invalid. An id the request itself sent may be repeated in an error message, never in the data.

The tables are in `e2e/api-gateway-e2e/src/two-institute-queries.ts`:

| Table                          | Holds                                                                                           | The spec fails when                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `KIND_BY_NAME`, `KIND_BY_PATH` | which table an id argument names                                                                | a required argument has no rule                    |
| `VALUE_BY_PATH`                | fixed values for required arguments that are not ids                                            | the same                                           |
| `NOT_CALLED`                   | queries that cannot be called, with the reason                                                  | an entry names a query that no longer exists       |
| `WITHOUT_DATA`                 | queries that answer no caller with data, with the reason (mostly a kind the seed has no row of) | a query answers nobody with data and is not listed |
| `EXPECTED_TO_FAIL`             | queries whose check does not pass yet                                                           | a listed query passes                              |

A new query needs no entry when its id arguments use the names in `KIND_BY_NAME`.

### Mutations

A mutation is never called with the caller's own ids, so the spec leaves the seed as it found it.

- **Two calls per mutation and caller**: one with another institute's ids in every id argument, required or optional, and one with ids of no row in the same places. The first is left out when the other institute has no row of any kind the mutation names.
- **A mutation fails** when:
  - a response holds a forbidden id;
  - the two calls are answered differently (another institute's id must look exactly like an id that does not exist);
  - the answer is `INTERNAL_ERROR`, or the generated document is not valid GraphQL;
  - a row changed. Before the first mutation and after each one, the spec counts the rows, the latest `updated_at` and the deleted rows of every table that belongs to the three institutes, the two resellers and their people (read-only), and compares.
- **Arguments that are not ids** are generated from their type. A mutation that every caller is refused as invalid input never looked at an id: it fails the spec until `VALUE_BY_PATH` gives it a value that passes validation.

The tables are in `e2e/api-gateway-e2e/src/two-institute-mutations.ts`:

| Table                            | Holds                                                                                  | The spec fails when                                                          |
| -------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `KIND_BY_NAME`, `KIND_BY_PATH`   | which table an id argument names (added to the query table's names)                    | an argument of type `ID` has no rule, required or not; a kind names no table |
| `KINDS_WITHOUT_INSTITUTE`        | kinds whose rows belong to a person or the platform, so an id of no row is always sent | —                                                                            |
| `VALUE_BY_PATH`, `VALUE_BY_TYPE` | values for arguments that are not ids                                                  | a required argument has no value                                             |
| `MUTATIONS_NOT_CALLED`           | mutations with an id that are not called, with the reason                              | an entry names a mutation that no longer exists                              |
| `MUTATIONS_REFUSED_AS_INVALID`   | mutations refused as invalid input by every caller, with the reason                    | a mutation is refused that way and not listed, or is listed and no longer is |
| `MUTATIONS_EXPECTED_TO_FAIL`     | mutations whose check does not pass yet                                                | a listed mutation passes                                                     |
| `TABLES_NOT_COMPARED`            | tables left out of the row comparison, with the reason                                 | —                                                                            |

An id typed as `String` in the schema gets a kind only when it is listed by hand.

### What the scan does not prove

- A mutation is sent another institute's id only for kinds that institute has a row of. Alone on a fresh seed that leaves out the mutations on files, groups, invoices, payments, certificates and transfer certificates; in a full run the earlier specs create some of those rows.
- Every id of a mutation is replaced at once, so the scan does not say which id was refused, and it never runs the normal case. The foreign-id specs (`apps/api-gateway/src/__tests__/foreign-id-coverage.ts`) send each id on its own with every other argument valid, and stay the proof for a single operation.
- Subscriptions are not called.

Set `TWO_INSTITUTE_REPORT=<file>` to write every call's result as JSON.

## Security mutation run

A security test that cannot fail proves nothing, and nobody notices until an audit. `pnpm test:security-mutations` (`scripts/security-mutations.ts`) weakens one security rule at a time, runs the specs that should refuse the result, and requires at least one test to fail. It is slow, so it is not part of `pnpm ci:check`: run it after a change to a row policy, a grant, a trigger, the ability guard or the response check, and before a release.

| Group      | What is weakened                                                                                                               | Found from                                                             | Specs that must notice                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `policies` | The `USING` or the `WITH CHECK` expression of one row policy of `roviq_app`, `roviq_reseller` or `roviq_user` passes every row | the catalog (`pg_policies`), up to two mutations per policy            | `row-policies-refuse-foreign-rows.integration.spec.ts`, then the whole integration project |
| `keys`     | One foreign key that carries `tenant_id` is dropped, or one trigger of the same-tenant-or-none rule is disabled                | the catalog (`pg_constraint`, `pg_trigger`)                            | `same-tenant-foreign-keys.integration.spec.ts`                                             |
| `rules`    | One trigger is disabled, one CHECK is dropped, or one privilege is granted                                                     | `RULE_MUTATIONS` in `scripts/security-mutations/mutations.ts`          | the database specs, then the whole integration project                                     |
| `code`     | One check is taken out of the application code by a patch                                                                      | `CODE_MUTATIONS`, each a file in `scripts/security-mutations/patches/` | the specs named beside the patch                                                           |

`privilege-manifest.integration.spec.ts` compares every policy and grant with a text file, so it fails on any database mutation. It is left out of every database mutation except the one that names it: the run asks for a spec that attempts the forbidden statement, not for one that sees the catalog changed.

```bash
pnpm test:security-mutations                   # everything (about an hour)
pnpm test:security-mutations --only rules      # one group: policies, keys, rules or code
pnpm test:security-mutations --match sections  # mutations whose name contains the text
pnpm test:security-mutations --list            # print the mutations and stop
pnpm test:security-mutations --e2e             # also the patches that need the e2e stack (after pnpm e2e:up)
pnpm test:security-mutations --report out.md   # also write the report to a file
pnpm test:security-mutations --recover         # undo what a killed run left behind, and stop
```

The run first passes every spec with nothing weakened (`--no-baseline` skips this); a spec that fails there, and fails again alone, stops the run, because a failure would prove nothing. For the same reason a failure in the whole integration project counts only when that file fails again alone, in a fresh copy with the same mutation: a few files fail now and then when the whole project runs side by side. The report gives each mutation one of three verdicts, and the command exits 0 only when every one is `noticed`:

- **noticed**: a test failed; the report names the first spec file.
- **not noticed**: every spec passed. The rule has no test: write one that attempts what the weakened rule would allow, as the role.
- **not applied**: the policy, trigger, constraint or code the mutation names is gone or changed. Update the list or the patch.

What it touches, and how it is put back:

- **`roviq_test` itself is never changed.** For the length of the run it is renamed to `roviq_test_original`, and every mutation gets a fresh copy of it under the name `roviq_test` (the specs find their database by that name). The copy is dropped after the mutation, and at the end the original gets its name back. Rows the specs leave behind go with the copies.
- **Only this instance's test database.** The script refuses any database name but `roviq_test`, any host but this machine and any port but this instance's `DEV_POSTGRES_PORT`, before it connects. It needs the database to itself: it does not start while a push gate from the same checkout is running, and an integration run started in this checkout during the run would read a weakened copy.
- **Patches are applied to the working tree** with `git apply` and taken out with `git apply --reverse`; uncommitted work in other lines of the same file is kept. The patch in flight is recorded in `node_modules/.cache/roviq-security-mutations/in-flight.json`.
- **Ctrl-C puts everything back.** A run that was killed is undone by the next start, or by `pnpm test:security-mutations --recover`: the copy is dropped, the original renamed back, the patch taken out.

Adding a mutation:

- A new table, row policy or same-tenant foreign key needs nothing: the run finds it.
- A new trigger, CHECK or withheld privilege gets a line in `RULE_MUTATIONS`.
- A fixed security bug gets a patch that takes the fix out, once the fix is merged: edit the code, save `git diff -- <file>` as `patches/<rule>.patch`, undo the edit, and add a line to `CODE_MUTATIONS` with the spec that proves the fix. The file name says which rule the patch removes and nothing else.

## Docker Compose Files

Compose files live under `docker/` and are selected explicitly per use case — this project does not use named `--profile` flags.

| File                 | What it starts                                                                                                   | When to use                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `compose.infra.yaml` | Postgres, Redis, NATS (infra only)                                                                               | Local dev infrastructure — apps run via Tilt                        |
| `compose.dev.yaml`   | Full dev stack (infra + apps, port 3000)                                                                         | Running the stack in Docker instead of Tilt                         |
| `compose.e2e.yaml`   | Migrated+seeded `roviq_test` stack on port 3004 (host 5435 for PG, 9004 for object storage (`E2E_STORAGE_PORT`)) | `pnpm test:e2e:api`, `pnpm test:e2e:ui`, CI `e2e-api`/`e2e-ui` jobs |
| `compose.app.yaml`   | Application-only bundle (no infra)                                                                               | Compose-in-compose reuse                                            |

Convenience scripts:

```bash
pnpm infra:up       # docker compose -f docker/compose.infra.yaml up -d
pnpm e2e:up         # scripts/e2e-compose.sh up -d --build --wait (re-seeds; recreates the backend if its source changed)
pnpm e2e:clean      # re-run migrate+seed on existing e2e stack
pnpm e2e:down       # stop e2e stack, keep volumes and .e2e/
pnpm e2e:nuke       # stop e2e stack, wipe volumes and .e2e/
```

Every e2e compose call goes through `scripts/e2e-compose.sh`. It sets `E2E_WORKSPACE`/`E2E_UID`/`E2E_GID` and pre-creates the bind-mount targets; calling `docker compose -f docker/compose.e2e.yaml` directly fails with "run via scripts/e2e-compose.sh".

**Database per test type:**

| Test type   | Database              | Port                           | Connection                    |
| ----------- | --------------------- | ------------------------------ | ----------------------------- |
| Unit        | None (mocked)         | —                              | —                             |
| Integration | `roviq_test`          | 5434                           | `DATABASE_URL_TEST` in `.env` |
| E2E (all)   | `roviq_test` (Docker) | 5435 (host) → 5432 (container) | Docker Compose                |
| Dev runtime | `roviq`               | 5434                           | `DATABASE_URL` in `.env`      |

## E2E Architecture

```
docker/compose.e2e.yaml
├── postgres (clean roviq_test DB via init-db.sh)
├── nats
├── redis
├── migrate-and-seed (db:reset --test + seed-e2e, exits)
├── api-gateway (waits for migrate-and-seed; `pnpm build:backend`, then runs the built gateway)
├── notification-service (waits for api-gateway healthy; runs the output it built)
└── [profile: vitest] vitest-e2e
```

Backend services share one toolchain-only image (`roviq-e2e-backend`, target `e2e` in `docker/Dockerfile.backend`: Node, curl, procps, pnpm). Nothing is installed or copied at image build time:

- The host checkout, including the host's `node_modules`, is bind-mounted at its **host path** (pnpm's bin shims embed absolute paths, so mounting at `/app` breaks module resolution).
- Containers run as the invoking user, so files they write stay owned by you (or the CI runner).
- `.e2e/dist` and `.e2e/nx` (git-ignored) are mounted over `dist/` and `.nx/` inside the containers. The host's `dist/` and `.nx/` are never touched, so Tilt's dev gateway and the e2e stack run side by side.
- Only `migrate-and-seed` declares the image `build`; the other services reference the tag. Several build definitions for one tag give it a new ID on every `up --build`, which recreates the containers.
- The gateway preloads `docker/e2e-payment-provider-stub.cjs`, which answers the Razorpay order and refund calls inside the process for the key id `rzp_test_e2e_stub` and refuses any other key. No e2e test reaches the provider.
- Requires a Linux host on the Node major in `.nvmrc`; run `pnpm install` on the host after dependency changes — there is no image rebuild.

### E2E stack decisions (ROV-277, 2026-11-16)

Each row is a decision with its reason. Evidence and timings: `docs/changelogs/testing-troubleshooting.md`, entries dated 2026-11-16.

| Decision                                                                                                                                                                                                                                                                                             | Why                                                                                                                                                                                                   | Do not                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| One toolchain-only image (`e2e` target) for all backend services; host checkout and `node_modules` bind-mounted                                                                                                                                                                                      | The old three ~2 GB images cost 4-8 minutes per CI job to install, build and export what the runner already had                                                                                       | Bake source or `node_modules` back into the e2e image           |
| Mount the checkout at its host path                                                                                                                                                                                                                                                                  | pnpm's `.bin` shims hard-code the host path in `NODE_PATH`; at `/app` the gateway failed with `Cannot find module 'axios'`                                                                            | Mount at `/app`                                                 |
| Container `dist/` and `.nx/` live in git-ignored `.e2e/`                                                                                                                                                                                                                                             | Keeps the host's `dist/` and Nx state untouched so Tilt's dev gateway and the e2e stack run together; CI can cache the folder directly                                                                | Point the mount at the host's `dist/`                           |
| Containers run as the invoking user                                                                                                                                                                                                                                                                  | Files written into the bind mount stay owned by the developer or the CI runner, so no `chmod`/`chown` steps                                                                                           | Hard-code a UID                                                 |
| api-gateway is the only Nx builder; notification-service runs its output                                                                                                                                                                                                                             | Two Nx processes writing `dist/libs` at once race                                                                                                                                                     | Run `nx serve` in a second container on the same `dist`         |
| Only `migrate-and-seed` declares the image `build`                                                                                                                                                                                                                                                   | Several build definitions for one tag gave it a new ID on every `up --build`, recreating the containers                                                                                               | Add `build:` to another service using the shared tag            |
| Every compose call goes through `scripts/e2e-compose.sh`                                                                                                                                                                                                                                             | It sets the workspace path and UID the compose file requires and creates the mount targets                                                                                                            | Call `docker compose -f docker/compose.e2e.yaml` directly       |
| CI caches `.e2e/nx/cache` together with `.e2e/nx/workspace-data`                                                                                                                                                                                                                                     | Nx ignores the cache folder without its index (`machine.db`)                                                                                                                                          | Cache the cache folder alone                                    |
| CI runs the Nx test targets directly after `pnpm e2e:up`                                                                                                                                                                                                                                             | `pnpm test:e2e:*` start and re-seed the stack a second time                                                                                                                                           | Use `pnpm test:e2e:*` in CI steps                               |
| Playwright uses its default worker count (no CI override)                                                                                                                                                                                                                                            | One worker made the suite fully serial; tests are `fullyParallel`-safe                                                                                                                                | Reintroduce `workers: 1` to hide a flaky test                   |
| Preflight polls 20s, prints the gateway log, then runs `e2e:up`                                                                                                                                                                                                                                      | A single 1s probe misfired                                                                                                                                                                            | Shorten it back to a single probe                               |
| The gateway container builds once and runs that output with plain `node`. `scripts/e2e-compose.sh` puts a hash of the backend source in the backend containers' environment (`E2E_BACKEND_FINGERPRINT`), so `up` recreates them when that source changed; `ci:check` always recreates them (ROV-288) | `nx serve` in the container rebuilt only the app, never `dist/libs`, so a library change left it failing to compile; its restarts died with `EADDRINUSE` or failed unrelated Playwright tests mid-run | Put a watcher back in the e2e stack                             |
| The UI target's cache hashes backend sources (`e2eStack`)                                                                                                                                                                                                                                            | With the CI job paused, a backend-only change would otherwise replay a cached UI pass and never run the suite                                                                                         | Remove `e2eStack` from `e2eFrontend` while the CI job is paused |

Known gaps accepted with these decisions:

- `git push --no-verify` or `SKIP_PREPUSH=1` skips the Playwright suite with no CI backstop.
- Re-seeding (`e2e:clean`, `e2e-seed`) resets the database under a live gateway; a gateway reload during it crashes the gateway until preflight restarts it.
- The e2e stack needs a Linux host on the Node major in `.nvmrc`.
- The `build` and `test` CI jobs now cache the Nx index (`.nx/workspace-data/*.db*`) with `.nx/cache`. On the host that index is named after `/etc/machine-id`, so it only helps if GitHub runners share a machine id; the `Report Nx cache index` step in each job says whether it did. Nx's supported way to share a cache across machines is a remote cache (Nx Cloud or `@nx/shared-fs-cache`), not adopted here.

### Deterministic Seed Data

The seeders in `libs/database/src/seed/` use deterministic UUIDs (`SEED_IDS` in `libs/database/src/seed/ids.ts`) so E2E tests can reference entities directly without querying. Credentials come from `libs/database/src/seed/fixtures.ts`, exported to tests by `e2e/shared/seed-fixtures.ts`:

| Entity                                                                        | ID                                              | Credentials                     |
| ----------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------- |
| Saraswati Vidya Mandir (NEP + CBSE)                                           | `00000000-0000-7000-a000-000000000101`          | —                               |
| Rajasthan Public School (Traditional + BSEH)                                  | `00000000-0000-7000-a000-000000000102`          | —                               |
| Admin user                                                                    | `00000000-0000-7000-a000-000000000201`          | admin / admin123                |
| Teacher user                                                                  | `00000000-0000-7000-a000-000000000202`          | teacher1 / teacher123           |
| Student user                                                                  | `00000000-0000-7000-a000-000000000203`          | student1 / student123           |
| Guardian user (student1; the e2e seed also links student2)                    | `00000000-0000-7000-a000-000000000205`          | guardian1 / Guardian123         |
| Principal user (`principal`)                                                  | `00000000-0000-7000-a000-000000000209`          | principal1 / principal123       |
| Subject teacher user (`subject_teacher`, Hindi periods)                       | `00000000-0000-7000-a000-000000000206`          | subjectteacher1 / teacher123    |
| Guardian user (two children: student6, student7)                              | `00000000-0000-7000-a000-000000000724`          | guardian4 / guardian123         |
| Students of guardian4                                                         | `00000000-0000-7000-a000-000000000707`, `…0708` | student6, student7 / student123 |
| E2e seed only: second reseller, sharing no account with the built-in reseller | `00000000-0000-7000-a000-000000000012`          | reseller2 / reseller123         |
| E2e seed only: Gyan Jyoti Vidyalaya, the second reseller's institute          | `00000000-0000-7000-a000-000000000103`          | admin3 / admin123               |
| Free plan                                                                     | `00000000-0000-7000-a000-000000000001`          | —                               |
| Pro plan                                                                      | `00000000-0000-7000-a000-000000000002`          | —                               |

Seeded students' admission numbers (`SEED_ADMISSIONS` in `libs/database/src/seed/fixtures.ts`) are built by the runtime's formatter from each institute's `admission_number_config`, the student's class and admission date, and the seed sets the counter of each series that holds a seeded student (`adm_no:N-`, `adm_no:`) to the highest seeded value. The next generated number in any class therefore never repeats a seeded one. A re-seed rewrites the seeded students' numbers and never lowers a counter, so a dev database that admitted Nursery students before this seed numbered its own needs `pnpm tilt trigger db-clean`: the rewrite would hit the unique admission-number index.

### What Goes Where

| Test type                     | Tool           | Location                   | Tests what                                                   |
| ----------------------------- | -------------- | -------------------------- | ------------------------------------------------------------ |
| GraphQL queries/mutations     | Vitest + fetch | `e2e/api-gateway-e2e/src/` | Auth flows, audit, RLS isolation                             |
| HTTP flow (billing lifecycle) | Vitest         | `e2e/api-gateway-e2e/src/` | Billing CRUD, subscription lifecycle                         |
| RLS isolation                 | Vitest         | `e2e/api-gateway-e2e/src/` | Cross-tenant data leakage prevention                         |
| Audit trail                   | Vitest         | `e2e/api-gateway-e2e/src/` | Mutation → NATS → audit log entry                            |
| Notification email            | Vitest         | `e2e/api-gateway-e2e/src/` | Welcome email with the temporary password, read from Mailpit |
| Paid billing                  | Vitest         | `e2e/api-gateway-e2e/src/` | Paid plan assignment, gateway interaction                    |
| Browser UI                    | Playwright     | `e2e/<app>-e2e/src/`       | Login flows, institute picker                                |

## Test Structure

```
tests/                                        # Project-wide tests (doc sync, cross-cutting validations)
libs/shared/common-types/src/__tests__/       # CASL types, role ability definitions
libs/frontend/auth/src/__tests__/             # JWT decode, token expiry logic
libs/backend/casl/src/__tests__/              # AbilityFactory (caching, conditions, rule merging)
apps/api-gateway/src/auth/__tests__/          # AuthService (login, register, refresh, logout)
e2e/api-gateway-e2e/
├── src/
│   ├── helpers/                              # Shared E2E helpers (gql-client, auth, ws-client)
│   ├── auth.e2e.test.ts                      # Auth flow (login, selectInstitute, refresh, logout)
│   ├── audit.e2e.test.ts                     # Audit pipeline + RLS + immutability
│   └── rls-isolation.e2e.test.ts             # Cross-tenant data isolation
├── global-setup.ts                           # API readiness check
└── vitest.config.ts
e2e/playwright.config.ts                      # Unified Playwright config (all 3 portals + cross-portal)
e2e/web-admin-e2e/src/                        # Admin portal specs + auth setup
e2e/web-institute-e2e/src/                    # Institute portal specs + auth setup
e2e/web-reseller-e2e/src/                     # Reseller portal specs + auth setup
e2e/cross-portal/src/                         # Cross-portal tests (multi-context, all auth states)
e2e/shared/                                   # Shared POM (LoginPage), SEED, E2E_USERS, preflight, console-guardian
```

## Unit Tests

Unit tests mock external dependencies (repositories, Redis, JWT). No running infrastructure needed.

The `unit-node` Vitest project runs with NestJS Logger output off (`libs/backend/testing/src/unit/silence-nest-logger.ts`); a spec that asserts a log line spies on `Logger.prototype`.

Key coverage:

- **AuthService**: password hashing, token generation, refresh rotation, reuse detection, logout
- **AbilityFactory**: Redis caching, DB fallback, condition placeholder resolution, role+user rule merging
- **JWT decode**: payload extraction, expiry with configurable buffer
- **Tenant extension**: UUID validation, AsyncLocalStorage context isolation
- **Circuit breaker**: creation, registry, failure thresholds, fallbacks

## E2E Tests

### Docker-based (recommended for CI and clean runs)

Uses `docker/compose.e2e.yaml` to spin up isolated infrastructure + services + test runners. No local setup required beyond Docker.

### Local (for rapid iteration)

Requires `pnpm tilt up` for infrastructure. Tilt handles migrations and seeding automatically.

### API Gateway — Vitest

Hits the GraphQL API via shared helpers (`gql-client.ts`, `auth.ts`).

#### Typed GraphQL operations

Operations live in `e2e/api-gateway-e2e/src/operations/*.graphql` (op names prefixed `E2e*` to avoid clashes with `apps/web` ops). `pnpm codegen` emits `TypedDocumentNode` constants in `src/__generated__/graphql.ts`. Specs import the `*Document` constants and pass them to `gql()` — variables and `data` shape are inferred, no manual generic.

**Two-tier schema drift coverage:**

| Tier         | Job       | Gate                                       | What it catches                                                                                                              |
| ------------ | --------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 1 (fast)     | `lint`    | `pnpm check:codegen-drift`                 | Stale `*.generated.ts` — a `.graphql` op file changed but the emitted `TypedDocumentNode` wasn't regenerated                 |
| 2 (thorough) | `e2e-api` | `pnpm codegen` → `git diff schema.graphql` | Stale `schema.graphql` — a resolver `@Field`/`@Query` changed but `pnpm codegen` wasn't rerun, so the schema itself is wrong |

Tier 2 runs the live api-gateway (already up in `e2e-api` at port 3004), introspects it, regenerates `schema.graphql`, and asserts `git diff` is clean. A resolver change shipped without `pnpm codegen` → tier 1 passes silently (generated files still match stale schema) but tier 2 fails with: _"schema.graphql is stale — run `pnpm codegen` locally and commit the update"_.

Coverage:

- Login: multi-institute (platformToken + memberships), single-institute (direct accessToken), wrong password, non-existent user
- selectInstitute: manage-all abilities for institute_admin, limited for teacher, condition placeholders resolved for student, rejected without token, rejected for wrong tenant
- `me` query: valid token, missing token, invalid token
- Refresh: token rotation, reused token rejection (rotation-reason cascade only — see `docs/auth.md` "Token Refresh")
- Logout: success, refresh token invalidation after logout
- Audit: full pipeline (mutation → NATS → consumer → DB), GraphQL query API, pagination, RLS isolation, immutability, @NoAudit opt-out
- RLS isolation: cross-tenant notification config isolation, unauthenticated rejection
- Notifications: email goes to the e2e Mailpit; `waitForEmail` in `e2e/api-gateway-e2e/src/helpers/mailpit.ts` reads it (used by `must-change-password.api-e2e.spec.ts`).

### Password policy

`NEW_PASSWORD_MIN_LENGTH` (in `libs/shared/common-types/src/lib/policy/password-policy.ts`) is the single source for the minimum-length policy enforced by `changePassword` on the server, the `@roviq/common-types` Zod schema on the client, and the e2e fixtures. Update that constant — not duplicates — when the policy changes.

### Playwright UI Tests (all portals)

A single `e2e/playwright.config.ts` drives all 3 portals plus cross-portal tests. One `globalSetup` runs `pnpm e2e:up` (idempotent), one `webServer` starts Next.js on port 4201 (separate from dev port 4200). Subdomain routing: `admin.localhost:4201` (platform), `reseller.localhost:4201` (reseller), `localhost:4201` (institute).

**Project groups** (Playwright `--project` filter):

| Group             | Portal    | Auth      | What it tests                                                           |
| ----------------- | --------- | --------- | ----------------------------------------------------------------------- |
| `admin-setup`     | admin     | —         | Produces `admin.json` storageState                                      |
| `institute-setup` | institute | —         | Produces `institute.json` storageState                                  |
| `reseller-setup`  | reseller  | —         | Produces `reseller.json` storageState                                   |
| `admin-login`     | admin     | none      | Login form, validation, redirect                                        |
| `institute-login` | institute | none      | Login form, institute picker                                            |
| `admin`           | admin     | admin     | Dashboard, institutes, audit logs, navigation                           |
| `institute`       | institute | institute | Students, staff, guardians, academics, groups, settings                 |
| `reseller`        | reseller  | reseller  | Billing, plans, subscriptions                                           |
| `cross-portal`    | all       | all 3     | Multi-portal flows (e.g., institute visible to both admin and reseller) |

**Running subsets:**

```bash
pnpm test:e2e:ui                              # all portals + cross-portal
pnpm test:e2e:ui -- --project=admin*          # admin setup + login + authenticated
pnpm test:e2e:ui -- --project=institute*      # institute only
pnpm test:e2e:ui -- --project=cross-portal    # cross-portal only
pnpm test:e2e:ui -- --project=admin -g "dashboard"  # single test by grep
```

### Cross-Portal Tests

Tests in `e2e/cross-portal/src/` verify flows that span multiple portals. They depend on all 3 auth setup projects and use `newSignedInContext(browser, 'admin', testInfo.timeout)` to switch between authenticated portal sessions within a single test.

**Saved sign-ins are renewed by the tests, not by the app.** A saved sign-in (`e2e/playwright/.auth/*.json`) holds one refresh token, and the API signs a user out everywhere when a replaced refresh token is shown again. `e2e/shared/auth-state.ts` therefore signs in again before a file is old enough for any test to renew from it (platform tokens last five minutes). The `test` object of `e2e/shared/console-guardian.ts` does this for the project's `storageState`; a spec that opens a context itself calls `newSignedInContext()`, which also restores the tokens on each page load; it never passes a path to the file.

Example: admin sees an institute → reseller portal also lists it.

Pattern:

1. Create context with admin storageState → navigate admin portal → assert
2. Close admin context
3. Create context with reseller storageState → navigate reseller portal → assert
4. Close reseller context

## Quality Guardrails

Beyond correctness, the test suite enforces a few cross-cutting quality properties.

### Accessibility (axe-core)

Every Playwright test runs a WCAG 2.0/2.1 A+AA scan via `@axe-core/playwright` on its final page state. The scan is configured in `e2e/shared/console-guardian.ts` and is on by default (`checkAccessibility: true`).

- **Only `critical` impact fails the test** — missing form labels, non-keyboard-reachable controls, zero-contrast text. These are real barriers.
- **Serious / moderate / minor violations** (color contrast variance, landmark nesting, etc.) are surfaced as `a11y-non-critical` test annotations in the HTML report so they can be triaged over time without blocking CI.
- Known third-party noise is excluded: `[data-sonner-toaster]`, and the Radix UI rules `scrollable-region-focusable`, `aria-hidden-focus`, `document-title`.
- Opt out per-test when needed: `test.use({ checkAccessibility: false })` — used by visual-regression specs where a11y is already covered elsewhere.
- The fixture also reports missing i18n keys, unexpected console errors, and GraphQL responses that contain an `errors` array.

### Visual regression (Playwright screenshots)

Per-portal `visual-regression.e2e.spec.ts` files snapshot the login page, dashboard, and a representative data table. `toHaveScreenshot()` compares against PNG baselines committed to `e2e/web-*-e2e/src/visual-regression.e2e.spec.ts-snapshots/`.

- 1% diff tolerance (`maxDiffPixelRatio: 0.01`) absorbs font-rendering and antialiasing drift.
- Update baselines after intentional UI changes: `pnpm test:e2e:ui -- --update-snapshots` (needs `pnpm e2e:up` first). Commit the regenerated PNGs in the same PR as the UI change.
- First-run behavior: Playwright auto-creates baselines when none exist. The first CI run after adding a new screenshot test passes; subsequent runs compare.

### CI guardrail scripts

Lightweight grep-based checks that catch degradation in test hygiene:

| Script                                  | Enforces                                                                                                                                                                                   | Wired into CI                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| `scripts/ci-check-integration-mocks.sh` | `*.integration.spec.ts` files cannot mock the database (Drizzle/Database/Pool). If a file needs a DB mock, it should be renamed to `*.spec.ts` (unit).                                     | Yes — via `pnpm test:check-integration` |
| `scripts/ci-check-skips.sh`             | Every static `.skip()`/`.todo()` must name its issue: `#123` (GitHub), or `ROV-123` for an issue made in Linear. Runtime conditional skips (`test.skip(condition, 'reason')`) are allowed. | Yes — via `pnpm test:check-skips`       |

The scripts are pure grep — fast enough to run in the `lint` job without extra install steps.

### Type-aware lint run (by hand)

Biome's React and Next rules are switched on in `biome.json` for `apps/web` and every library under `libs/frontend` (`linter.domains` in an override): Biome would otherwise enable them only for a package whose own `package.json` lists `react` or `next`, and no workspace package lists a third-party dependency.

Biome runs no rule that needs TypeScript's type information. oxlint has such rules; they are not part of `pnpm lint` or the push gate, because a run loads the type checker for the whole workspace (about 6 seconds) and most findings are style or test noise. Run it by hand before a milestone or after a large refactor. Nothing is installed in the repository:

```bash
pnpm --package=oxlint --package=oxlint-tsgolint dlx oxlint --type-aware -A all \
  -D typescript/no-floating-promises \
  -D typescript/switch-exhaustiveness-check \
  -D typescript/no-base-to-string \
  -D typescript/no-misused-spread \
  -D typescript/only-throw-error \
  -D typescript/require-array-sort-compare \
  apps libs ee e2e scripts
```

Add `-f json` to get the findings as JSON for counting by rule and by file.

| Rule                                                                  | What a finding can mean                                                                                    | How to read it                                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `no-floating-promises`                                                | A rejected promise that nobody handles: a lost error, or a crashed process in backend code                 | Check backend and script findings. In `apps/web` most are event handlers and effects that catch their own errors |
| `switch-exhaustiveness-check`                                         | A new enum value falls through a `switch` unhandled                                                        | A `switch` with a `default` branch is reported too; check that the default is the wanted result                  |
| `no-base-to-string`                                                   | Text shown or logged as `[object Object]`                                                                  | Check what type the value really has at run time                                                                 |
| `no-misused-spread`, `only-throw-error`, `require-array-sort-compare` | A spread that drops a prototype or iterates a string, a thrown value with no stack, a sort by string order | Few findings; read each                                                                                          |

Left out on purpose, because they report hundreds of lines that are not defects here: `unbound-method` (every `expect(mock.method)` in a spec), `no-misused-promises` (async handlers passed to `onClick` and `onSubmit`), `no-unnecessary-condition` and `no-unnecessary-type-assertion` (style).

## Adding Tests

**Unit tests:** Create `__tests__/your-file.test.ts` in the relevant project. The project's `vitest.config.ts` picks it up automatically. NX caches results — only re-runs when source files change.

**Project-wide tests:** Add `*.test.ts` files in `tests/`. These run with their own `tests/vitest.config.ts` (not NX-managed). Run via `npx vitest run --config tests/vitest.config.ts`. Use this for cross-cutting validations like doc sync checks that don't belong to any specific lib.

**API e2e (Vitest):** Add `*.e2e.test.ts` files under `e2e/api-gateway-e2e/src/`. Use shared helpers from `src/helpers/`.

**Portal e2e:** Add `*.e2e.spec.ts` files under `e2e/web-<scope>-e2e/src/`. The unified `e2e/playwright.config.ts` picks them up automatically — no per-project config needed.

**Cross-portal e2e:** Add `*.e2e.spec.ts` files under `e2e/cross-portal/src/`. Use `newSignedInContext(browser, '<name>', testInfo.timeout)` (`e2e/shared/auth-state.ts`) to switch portals within a test.

## E2E Quick Reference

| What                     | Value                                                          |
| ------------------------ | -------------------------------------------------------------- |
| E2E database             | `roviq_test` (NOT `roviq`)                                     |
| E2E postgres port (host) | `5435`                                                         |
| E2E API gateway port     | `3004`                                                         |
| Query from host          | `psql -h localhost -p 5435 -U roviq -d roviq_test`             |
| Query from Docker        | `docker exec roviq-e2e-postgres-1 psql -U roviq -d roviq_test` |

These are the instance 0 values. In a parallel dev instance every port is shifted by `slot × 20` and the compose project is `roviq-e2e-<slot>`: see `docs/infrastructure.md` → "Parallel dev instances".
| Full reset | `pnpm e2e:down && pnpm e2e:up` |
| Re-seed only | `pnpm e2e:clean` |
| Code changes | Backend containers run a fixed build. After editing backend code run `pnpm e2e:up` (or `pnpm test:e2e:api`, which calls it): it recreates api-gateway and notification-service when the backend source changed |
| Seeding | Every `compose up` re-runs `migrate-and-seed` (an exited one-shot is started again), so `pnpm e2e:up` already resets and seeds `roviq_test`. Pass `--no-deps` to `run` for anything that must not re-seed |
