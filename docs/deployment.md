# Production deployment

What a production deploy of Roviq needs beyond running the containers. Each section names the change that introduced the requirement, so a reader can trace why it exists. Add to this file whenever a change needs something from production that development does not.

## Hosts

The single web app serves all three portals and picks the portal from the host name (`apps/web/src/middleware.ts`):

| Portal         | Host                 |
| -------------- | -------------------- |
| Platform admin | `admin.roviq.com`    |
| Reseller       | `reseller.roviq.com` |
| Institute      | `app.roviq.com`      |

Each host serves its own portal only; another portal's path answers 404 there. The host chooses which pages are shown, and which portal a passkey signs in to: the gateway reads the portal from the origin of the page the passkey was used on (`docs/auth.md` → "Every portal: a passkey"), so the gateway needs the same two settings as the web server. Its other guards and scopes do not depend on the host.

Two settings (#670), read at run time by the web server and by the API gateway, not compiled into the image, name the portal hosts when they do not start with `admin.` and `reseller.`:

| Variable                | Example                                              | Effect                                       |
| ----------------------- | ---------------------------------------------------- | -------------------------------------------- |
| `ADMIN_PORTAL_HOSTS`    | `portal-admin.example.test`                          | These hosts serve the platform admin portal. |
| `RESELLER_PORTAL_HOSTS` | `portal-reseller.example.test,partners.example.test` | These hosts serve the reseller portal.       |

Each is a comma-separated list of host names, compared in lower case without the port; spaces and empty entries are ignored. A portal whose list is set is served on its listed hosts only, so `admin.<anything>` is then an institute host. A portal whose list is empty keeps the label rule: hosts whose first label is `admin` or `reseller`. Every other host is the institute portal. Development and e2e leave both empty. A deployment that sets them also sets `NEXT_PUBLIC_INSTITUTE_URL` (below): the browser cannot read these settings, so without it impersonation cannot find the institute portal from a configured host.

## Web app environment

`NEXT_PUBLIC_*` values are compiled into the browser bundle, so they must be set when the web image is **built**, not only when it runs.

| Variable                    | Production value        | Why                                                                                                                                                                                                                                                                                   |
| --------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`       | the public API origin   | Every browser request goes here.                                                                                                                                                                                                                                                      |
| `NEXT_PUBLIC_INSTITUTE_URL` | `https://app.roviq.com` | ROV-101. Admin and reseller impersonation opens the institute portal in a new tab at this origin. When unset, the origin is derived by dropping `admin.`/`reseller.` from the current host, which gives `roviq.com`, not `app.roviq.com`, so impersonation would open the wrong site. |

The web server also reads two values when it starts, for the content security policy it sends (`docs/frontend.md` → "Content security policy"):

| Variable             | Production value                                   | Why                                                                                        |
| -------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `S3_PUBLIC_ENDPOINT` | the origin presigned file links are signed for     | The browser may load from and upload to this origin only. Same value as the API gateway's. |
| `S3_PUBLIC_BASE_URL` | the public bucket's base URL (a CDN in production) | Branding images are loaded from here. Same value as the API gateway's.                     |

Without them the pages load, but an uploaded image or a file upload is blocked by the browser. The web app sends `Strict-Transport-Security` in production, so its hosts must be served over HTTPS only.

## Database migrations

Run `pnpm db:migrate` (Drizzle `migrate`, connecting with `DATABASE_URL_MIGRATE`, the `roviq` owner role) **before** the new API version takes traffic. The chain in `libs/database/migrations/` builds an empty database by itself: the prereq migration, one generated baseline and one custom migration for what the schema cannot declare (functions, triggers, FORCE ROW LEVEL SECURITY, table and column privileges, the partitioned `audit_logs` and its first partitions). Several security rules live in the database, and the API relies on them being there.

**All pending migrations run in one transaction.** `drizzle-kit migrate` applies every migration the database lacks in a single transaction and records them in `drizzle.__drizzle_migrations` in the same one. When a statement fails (for example a new unique rule meets two existing rows that break it), PostgreSQL undoes the whole run, table and index changes included: the database is as it was, no migration is recorded, and the running API is unaffected. Two kinds of statement break this, and `pnpm check:migration-statements` refuses both: one PostgreSQL will not run inside a transaction (`CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, `VACUUM`, `ALTER SYSTEM` and the like; a migration of its own does not help, as the runner wraps every pending migration together), and transaction control (`BEGIN`, `COMMIT`, `ROLLBACK`), where a `COMMIT` keeps the statements before it even when a later one fails. Because the whole chain is one transaction, a value added with `ALTER TYPE … ADD VALUE` cannot be used by a later migration of the same run; `pnpm check:migrations`, which builds an empty database from the whole chain in one run, fails on that.

**A deploy, in order:** back up the database, migrate, run the essential seed (below), start the new apps. Before a release reaches production, run its migrations once on a database restored from a recent backup: real rows can refuse a rule that seed data accepts, such as a duplicate or an empty value. Such rows are cleaned, by the institute or by a migration the owner agrees to, before the migration that adds the rule.

**When the migration succeeds and the new apps do not start,** start the previous release's apps again (`scripts/staging/staging-deploy.sh` does this). They now run on the new schema. There are no down migrations: going back means a new migration that undoes the change, or a restore from the backup, which loses every write made since it was taken. So a release's migrations should leave a schema the previous release's code still works with:

| The migration…                                                                                        | The previous release's code                  |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| adds a table, a column that may be empty or has a default, an index                                   | works                                        |
| adds a rule (unique, check, not null on a column the old code always fills)                           | works until it writes a row the rule refuses |
| drops or renames a table or column, changes a column's type, adds a required column without a default | fails                                        |

**Before launch** a release goes out with the apps stopped: stop the API, migrate, start the new API, with no rolling overlap. The notes below that say "migrate and start the API together" rely on this. **After launch** apps are replaced while the old ones still serve requests, so a change from the last row of the table is split across releases (expand and contract): add the new shape and write to both old and new; once no running code reads the old shape, drop it in a later release. A new required column is added nullable, filled, and made required in a later release. A breaking change never ships in the same release as the code that stops using the old shape.

**The migration role must be allowed to create an event trigger.** Two exist: one secures every `*_live` view, one enables and forces row security on every new table (`enforce_table_row_security`). PostgreSQL lets only a superuser create an event trigger, so `DATABASE_URL_MIGRATE` connects as one. `pnpm db:migrate` checks the role before it changes anything (`scripts/check-migration-role.ts`) and names what is missing. On a managed PostgreSQL service that has no superusers, set `MIGRATION_ADMIN_ROLE` to the administrative role the service provides: the check then requires the migration role to be a member of it, to hold `CREATEROLE` and to hold `BYPASSRLS`.

**The migration role must bypass row security.** It owns the `SECURITY DEFINER` functions that check a rule across institutes (`check_same_tenant_or_none`, `keep_referenced_tenant`), and row security is forced on every table, also for its owner. A superuser bypasses it; another owner needs `BYPASSRLS`. Where the owner does not bypass it, the two functions refuse every statement they check, with a message that says so.

**Then run the essential seed** (`pnpm db:seed:essential`, same connection) on every deploy. Besides the system user and the system roles, it rewrites every reseller's copy of the reseller roles and the abilities of every institute's default roles from the code. A deploy that skips it leaves existing resellers and institutes on the previous release's abilities. `scripts/staging/staging-deploy.sh` runs it after the migration.

**Create the login role first.** The prereq migration creates `roviq_pooler` with the development password when the role does not exist. In production create it beforehand (`CREATE ROLE roviq_pooler LOGIN NOINHERIT PASSWORD '…'`) and give `DATABASE_URL` the same password; the migration then only adjusts its memberships. Do the same for `roviq_audit_writer` (`CREATE ROLE roviq_audit_writer LOGIN NOINHERIT PASSWORD '…'`), the login of `DATABASE_URL_AUDIT`: the SF-082 migration grants it INSERT on `audit_logs` and `dlq_messages` and nothing else. `roviq_user` needs nothing beforehand: its migration creates it without a login and grants `roviq_pooler` the right to switch to it, so the role that runs migrations must be allowed to create roles.

Consequences for operations:

- **Reseller suspension depends on the trigger.** The API no longer revokes refresh tokens itself when it suspends a reseller (`resellers_revoke_sessions` does). Deploying the API before the migration would let a suspended reseller's staff keep refreshing their sessions.
- **The system reseller cannot be suspended, deactivated or deleted, even by the database owner.** A maintenance script that tries will fail with `check_violation`. This is intended (ROV-102).
- **Deactivating a reseller team member depends on the trigger.** `resellerDeactivateTeamMember` only flips `is_active`; `reseller_memberships_revoke_sessions` ends the sessions.
- **A migration or a deploy seed that narrows a role takes effect up to 5 minutes later.** Role rules are cached for 5 minutes in `casl:role:<role id>` (reseller and platform callers) and `casl:role:<institute id>:<role id>` (institute callers), and neither a migration nor the essential seed (which rewrites the default roles) clears that cache, so the older, wider rules stay in force until it expires. Delete the `casl:role:*` keys right after a deploy that narrows a role.
- **Online invoice payment needs the gateway's checkout domains.** The institute portal loads `https://checkout.razorpay.com/v1/checkout.js` or `https://sdk.cashfree.com/js/v3/cashfree.js` in the browser; a Content-Security-Policy must allow them. Cashfree production also requires the institute portal domain to be whitelisted in the Cashfree dashboard, and its return URL is derived from the origin of `BILLING_RETURN_URL`.
- **The upper snake case migration (ROV-227) and the API change together.** Stop the API, run the migration, then start the new API, with no rolling overlap: the old code writes lowercase values the new checks refuse, and a token revoked with a reason the old code does not know is read as token reuse and ends every session of its user.
- **Consent needs a published privacy notice.** After the privacy notice migrations `consent_records.privacy_notice_id` is required: an API from before them cannot record consent, so migrate and start the new API together. Consent stored earlier is pointed at a placeholder notice (version 0). An institute's guardians cannot give a new consent until its admin publishes a notice (`docs/features/consent-and-privacy.md`).
- **Documents and addresses.** Migrate and start the API together; a database whose old rows stop the migration is reset ([documents and addresses](#documents-and-addresses)).
- **Ended subscriptions and suspension sources (ROV-369).** The migration adds `subscriptions.ended_at` with a check that every `CANCELLED` or `EXPIRED` subscription has one, so a database that already holds such rows refuses it: reset that database (nothing is in production, so there is no backfill). Migrate and start the API together: the old API suspends institutes without a source.
- **A refresh token can be inserted only for an active membership.** Data imports that create `refresh_tokens` rows directly will be refused for memberships that do not exist or are not active.

The full list of database-enforced rules and the tests that prove them is in `docs/testing.md` → "Security invariants".

## Object storage

The gateway needs an S3-compatible store and all eight `S3_*` variables (see `.env.example`);
it refuses to start without them. Production uses a managed S3-compatible service; dev and CI use
RustFS. Buckets are created by infrastructure, never by the app.

Outside development and test the gateway also refuses to start when `S3_PUBLIC_ENDPOINT` or
`S3_PUBLIC_BASE_URL` is not https or is a portal host from `ALLOWED_ORIGINS`, when `S3_ENDPOINT` is
plain http to anything but a private host (a service name or `127.0.0.1`), or when both buckets
have the same name.

To point an environment at a store:

1. Create both buckets and set the variables.
2. `pnpm storage:configure` applies the CORS rule and the lifecycle rules to the two existing
   buckets, reads them back and exits 1 when the store did not keep one as written (`--dry-run`
   prints them as JSON for a store configured by hand). Rules already on a bucket under other ids,
   such as a version expiry or a replication rule, are kept; ours are replaced by id. It never
   creates a bucket or writes a bucket policy. Run it with an administrative key that may read and
   write bucket CORS and lifecycle configuration, not the app's key, which needs no such rights.
3. `pnpm storage:check` must pass in full; it is the test of whether a store is usable. A check
   that cannot apply prints `SKIP` (the plain-http check against an http endpoint) and does not
   fail the run.

Both scripts read the `S3_*` variables, plus an optional `S3_SESSION_TOKEN` for temporary
credentials. To run them with an administrator's `aws login` sign-in instead of a stored key, map
the output of `aws configure export-credentials --format env`: `AWS_ACCESS_KEY_ID` →
`S3_ACCESS_KEY`, `AWS_SECRET_ACCESS_KEY` → `S3_SECRET_KEY`, `AWS_SESSION_TOKEN` →
`S3_SESSION_TOKEN`. The app itself never uses a session token: it runs with the scoped key.

Required on any provider:

- **Two buckets**: `S3_BUCKET_PRIVATE` with all public access blocked, and `S3_BUCKET_PUBLIC`
  readable without sign-in at `S3_PUBLIC_BASE_URL` (objects only, no listing); behind a CDN the
  bucket itself can stay closed. The public bucket holds branding and nothing else.
- **`S3_PUBLIC_ENDPOINT`** must be the address browsers reach, because presigned URLs are signed
  for that host. **`S3_PUBLIC_BASE_URL`** is the public bucket's base URL: the bucket's own https address, or a CDN in front of it.
- **CORS** on the private bucket: allow `PUT` and `GET` from the three portal origins only, with
  the `Content-Type` request header. Without it every browser upload fails, while server-side
  tests still pass. The rule is in `scripts/lib/storage-rules.ts`, shared by `storage:init` (dev)
  and `storage:configure`.
- **Separate origin**: serve storage from a domain that is not a portal domain, so an uploaded
  file can never run script in a portal's origin.
- **Encryption at rest** and TLS only.
- **Lifecycle** (`storage:configure`): abort incomplete multipart uploads after one day, expire
  abandoned uploads under `pending/` after two days (the app's sweeper removes them after one), and
  expire `__storage-check__/` leftovers after one day.
- **Versioning and erasure**: with versioning on, a deleted or erased file stays in the bucket as
  an old version until the lifecycle expires it. Expire non-current versions and delete markers
  after a fixed number of days, and state that period wherever erasure is promised. A replica
  bucket keeps versions of its own: give it the same expiry, or erased files live on there.
- **Backups**: replicate or back up the private bucket; the database alone cannot restore files.
- **Credentials**: an access key limited to these two buckets (get, put, delete, list, copy).
- `/api/health` answers 503 when either bucket is missing or unreachable; the gateway's log and the admin monitoring page name storage as the cause.

Provider notes:

|                                      | AWS S3                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Cloudflare R2                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `S3_REGION`                          | `ap-south-1` (Mumbai)                                                                                                                                                                                                                                                                                                                                                                                                                                            | `auto`                                                                                                                                          |
| `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` | `https://s3.ap-south-1.amazonaws.com`                                                                                                                                                                                                                                                                                                                                                                                                                            | `https://<account-id>.r2.cloudflarestorage.com`                                                                                                 |
| Public bucket                        | either served directly: block public ACLs, allow a bucket policy granting `s3:GetObject` on `<bucket>/*` to everyone (no `s3:ListBucket`, no writes) plus a deny for requests without TLS; or behind CloudFront with origin access control (OAC), the bucket fully blocked and its policy allowing `s3:GetObject` to that distribution alone (`AWS:SourceArn`). A new AWS account must be verified by AWS Support before it can create a CloudFront distribution | no bucket policies: connect a custom domain to the bucket (public access)                                                                       |
| `S3_PUBLIC_BASE_URL`                 | served directly: `https://<bucket>.s3.ap-south-1.amazonaws.com`; behind CloudFront: the distribution's domain (or a custom domain on it)                                                                                                                                                                                                                                                                                                                         | the custom domain                                                                                                                               |
| Data location                        | stays in the Mumbai region                                                                                                                                                                                                                                                                                                                                                                                                                                       | pick the location or jurisdiction when creating the bucket; confirm it meets the data-residency position for student records before choosing R2 |
| Cost shape                           | storage plus per-GB download fees                                                                                                                                                                                                                                                                                                                                                                                                                                | lower storage price, no download fees                                                                                                           |

The R2 column is from Cloudflare's documentation and has not been run against this codebase.
`pnpm storage:check` decides: in particular it proves that a presigned upload is refused when the
body's size or type differs from what was signed, which the upload design depends on, and that the
upload URL carries no checksum parameter. The S3 clients compute checksums only when an operation
requires one: by default the SDK signs a CRC32 of an empty body into every presigned upload URL,
which a strict store compares with the real upload and refuses.

## Malware scanning of uploads

**Off in production for now** (owner's decision, 2026-11-21): with `FILE_SCANNER` unset, a
production gateway stores and serves uploaded documents unscanned and logs a warning at start.
The scanning code is in place (ROV-303); turning it on needs only the steps below.

What scanning does when on: every uploaded file that is not an image (PDF, CSV, XLSX) is
scanned before it can be attached to a record. Images are not scanned: they are re-encoded, and
only the re-encoded sizes are stored.

`FILE_SCANNER` values:

- `off`: no scanning. The default when `NODE_ENV=production`.
- `clamav`: scan through a ClamAV daemon. Needs `CLAMAV_HOST` (and `CLAMAV_PORT` if not 3310);
  the gateway does not start without it.
- `eicar`: detects only the EICAR test file. The default outside production, for development
  and automated tests; refused when `NODE_ENV=production`.

To turn scanning on:

- Run the `clamav/clamav` image (the commented `clamav` service in `docker/compose.app.yaml`)
  and set `FILE_SCANNER=clamav` and `CLAMAV_HOST` on every api-gateway.
- **Memory and start-up:** `clamd` keeps its signatures in memory, about 1.5 GB. The first start
  downloads the signature database; keep `/var/lib/clamav` on a volume. The image runs
  `freshclam` itself, so it needs outbound HTTPS to `database.clamav.net`.
- **Not reachable from outside:** `clamd` has no authentication. Keep port 3310 on the private
  network only.
- **Size limit:** the largest upload is 50 MB. `clamd` refuses a stream above its
  `StreamMaxLength` (100 MB in the official image); do not lower it below 50 MB.
- **When the scanner is down** uploads of documents fail with `FILE_SCAN_UNAVAILABLE` and can be
  retried; nothing unscanned is attached. Alert on the health check of the container.
- **An infected file** is refused with `FILE_INFECTED`, its bytes are deleted and its `files`
  row stays with status `QUARANTINED`. A `FILE.quarantined` event and an audit entry
  (`quarantineFile`) name the uploader and the institute.
- **To test a deployment** upload the EICAR test file as a `.csv` where a CSV is accepted (bulk
  student import). ClamAV recognises EICAR only at the start of a file, so an EICAR string
  placed after a PDF header is reported clean.

## Response scope check

The api-gateway refuses a result that carries another institute's or reseller's id
(`docs/architecture.md` → "Response scope check"). Nothing needs setting: with
`RESPONSE_SCOPE_CHECK` unset the mode is `refuse`. Set `report` on every api-gateway only while a
wrong refusal is being fixed, and never `off` in production. Load the alert
`api_foreign_scope_response` with `pnpm observability:load`.

## GraphQL error responses

A GraphQL error carries a stack trace (`extensions.stacktrace`) only when the api-gateway runs with
`NODE_ENV=development` (`apps/api-gateway/src/app/app.module.ts` →
`includeStacktraceInErrorResponses`). The backend image sets `NODE_ENV=production`
(`docker/Dockerfile.backend`), so nothing needs setting; never start a deployed api-gateway with
`NODE_ENV=development`. `error-handling.api-e2e.spec.ts` asserts on the e2e stack that an error holds
`code` and `statusCode` and nothing else.

Confirm it on staging and on production after the first deploy and after any change to how the
api-gateway is started: send a sign-in with a wrong password to `/api/graphql` and read
`errors[0].extensions` in the response. It holds `code` and `statusCode`; a `stacktrace` key there
is a leak, and the deploy is rolled back.

## Telemetry and shutdown

- **OpenObserve** stores logs, metrics and traces and runs the dashboards and alerts
  (`docs/infrastructure.md` → "Observability"). `docker/compose.app.yaml` runs it as the
  `openobserve` service with a memory limit (2 GB), a CPU limit, a named data volume
  (`roviq-openobserve`), bounded cache, memtable and write-ahead-log sizes and 30 days of
  retention. It publishes no port: reach its UI over the private network (a reverse proxy
  with its own access control, or an SSH tunnel to port 5080). It shares the server with the
  apps, so it goes down with them: an uptime check from outside is still needed.
- **Required variables** (compose refuses to start without them): `OPENOBSERVE_USER` (an
  email address; it becomes OpenObserve's first user and receives alert emails),
  `OPENOBSERVE_PASSWORD` (8 to 128 characters with a lower-case letter, an upper-case letter,
  a digit and a special character, or the container exits) and `OTEL_EXPORTER_OTLP_HEADERS`,
  the gRPC metadata the gateway's and the notification service's exporters send:
  `authorization=Basic <base64 of user:password>,organization=default,stream-name=default`
  (`printf '%s' "$OPENOBSERVE_USER:$OPENOBSERVE_PASSWORD" | base64 -w0`).
- **One account for everything.** The open-source OpenObserve has only full-access roles, so
  the exporters, the gateway's queries and the loader all use `OPENOBSERVE_USER`. Anyone who
  can read the gateway's environment can read and delete all telemetry. The web app does not
  hold the account: the admin portal's observability pages ask the gateway
  (`adminObservability…` queries, platform scope), which builds every query itself.
- **Alert emails** need a mail server: set `OPENOBSERVE_SMTP_ENABLED=true`,
  `OPENOBSERVE_SMTP_HOST`, `OPENOBSERVE_SMTP_PORT`, `OPENOBSERVE_SMTP_USER`,
  `OPENOBSERVE_SMTP_PASSWORD`, `OPENOBSERVE_SMTP_FROM` and, if not STARTTLS,
  `OPENOBSERVE_SMTP_ENCRYPTION`. OpenObserve does not save an alert without a destination, so
  without a mail server the loader loads the dashboards and then stops with a message.
  More recipients: add them as users in OpenObserve and list them in `OPENOBSERVE_ALERT_EMAILS`.
- **Each deploy** runs `pnpm observability:load` with `OPENOBSERVE_URL`, `OPENOBSERVE_USER` and
  `OPENOBSERVE_PASSWORD` set, from a place that can reach port 5080. It creates or updates the
  dashboards and alerts in `docker/openobserve/` and changes nothing when they already match.
- **The web image** needs `NEXT_PUBLIC_OPENOBSERVE_URL` at build time: the address at which an
  operator's browser reaches the OpenObserve UI, used by the "Open in OpenObserve" links.
- **Telemetry is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set.** Unset, an app starts
  no SDK and exports nothing; set to an unreachable address, every export fails and the data
  is lost. Application logs also stay on the server's disk through Docker, which is the
  fallback when OpenObserve is down.
- **What is exported.** Only fields from two written lists; everything else is dropped before
  it leaves the process.
  - **Logs** (`LOG_FIELDS` in `libs/backend/telemetry/src/log-fields.ts`): the message, level,
    module, trace id, institute and user ids, a correlation id, an error code, and for a
    request its method, path and status (no headers, body, cookies, variables or query
    string). An error is written as its type, message, stack and code, and the same for its
    causes: every other property of the error object is left out. Every logger is built by
    `createListedLogger`, which applies the list to each record and to the bindings of every
    child logger. A field that is not listed is dropped and its name is written in
    `dropped_fields`, so that it is either added to the list or removed from the call.
  - **Traces** (`SPAN_ATTRIBUTES` in `libs/backend/telemetry/src/span-fields.ts`): HTTP method,
    route, path without its query string, status, the client's IP address and user agent;
    SQL statements with placeholders, never their parameter values; GraphQL documents with
    every literal value replaced by `*`, never the variables; Redis command names without
    keys or values. `ListedAttributesSpanExporter` wraps the trace exporter and removes any
    other attribute from a span, its events and its links, naming it in
    `roviq.dropped_attributes`. The notification service's `/webhooks/` requests are not
    traced, since their path or query carries a secret.
  - **A failed query's values are never written.** The database driver appends the parameter
    values to the error message (`Failed query: … params: …`); the values are cut from log
    messages, error stacks and recorded span exceptions, and the statement stays.
  - **Metrics**: counts and durations labelled by route, institute id (`tenant_id`), stream
    and similar identifiers. Not exported: the host name in the telemetry resource, the
    process command line and the operating-system user.
- **What remains personal data in OpenObserve**: client IP addresses and user agents on
  request spans, institute and record ids in metric labels and log messages, and whatever a
  database or provider error message itself quotes (PostgreSQL repeats a rejected value in
  some messages, for example an invalid UUID). Treat the OpenObserve volume and its
  backups as personal data, and keep its retention period no longer than the application's
  own log retention.
- **Adding a log field or a span attribute** is a change to the list in the same pull request.
  A listed field holds an identifier, a name from the code, a count or a duration, never a
  header, a variable, a cookie, a body or a person's name, phone or e-mail.
  `log-fields.integration.spec.ts` sends requests with marker values in a header, a cookie,
  a query string, GraphQL variables and a webhook body and fails when one reaches a log line
  or when a line holds an unlisted field.
- **A log message is free text, so the code keeps personal data out of it.** A message quotes
  ids, counts, codes and names from the code; never a person's name, phone, e-mail or
  username, a password, token or one-time code, the values of a query, or text a user typed
  (a reason, a remark). An error is passed as the first argument, `logger.error({ err },
'what failed')`, so the listed serializer writes its type, message, stack and code; an error
  passed after the message is dropped by the logger, and one interpolated into the message
  skips the serializer. Nothing logs through `console`. `pnpm check:log-messages`
  (`scripts/check-log-messages.ts`, in the push gate) fails on an interpolated value whose
  name is on its list of personal names, on an error in or after the message, and on a
  `console` call; a call that is right as it is goes in its allowlist with the reason. The
  query log (`LOG_LEVEL=debug`) writes each statement with its placeholders and the number
  of values. `log-fields.integration.spec.ts` also drives a wrong password, a staff create
  and an impersonation with marker values, and `sms-delivery.integration.spec.ts` a refused
  and a failed-over send.
- On SIGTERM the gateway and the notification service stop accepting connections, finish
  in-flight requests, stop their consumers and Temporal workers, close NATS, Temporal, database
  pools and Redis, flush telemetry (at most 2 s) and exit 0. Past 10 s they exit 1 and log what
  had not closed. Give the container a stop grace period above 10 s (Docker's default of 10 s
  cuts it short; Kubernetes' 30 s is enough).

## Event consumers

The api-gateway is a JetStream consumer as well as a publisher (ROV-316). At start-up it creates
or updates its durable consumers (`gateway-*`) on the `ACADEMIC_YEAR`, `SECTION`, `STUDENT` and
`GROUP` streams and fails to start if NATS refuses, so its NATS account needs JetStream consumer
management on those streams. Every gateway instance binds the same durables and shares the work.
On the first start after this change the consumers receive the messages already retained in
those streams; the handlers are idempotent, so this is safe.

## Background workers

Temporal workers run inside the api-gateway process, switched on per instance with a
`*_WORKER_ENABLED=true` variable. Set each flag on exactly the gateway instances that should run
that worker; every instance needs `TEMPORAL_ADDRESS` to reach Temporal. A worker that fails to
start or stops (Temporal restarted, connection lost) tries to start again every 30 seconds.

- **`FILE_SWEEPER_WORKER_ENABLED`** (ROV-300): the hourly file sweeper (`docs/architecture.md` →
  "File sweeper"). It creates the `file-sweeper-hourly` schedule at start if Temporal does not
  have it, so it needs Temporal reachable at start; the schedule skips a run while the previous
  one is still going, so more than one instance is safe but wasteful. Without any instance
  running it, stale uploads and deleted files are never removed from storage. The storage
  access key needs delete rights on both buckets (already in the list under "Object storage").
  It connects with `DATABASE_URL` and runs its queries as `roviq_admin`.
- **`STUDENT_ADMISSION_WORKER_ENABLED`** (ROV-159, ROV-270): runs `StudentAdmissionWorkflow` and
  the offer expiry job on task queue `student-admission`, and brings the `admission-offer-expiry`
  schedule (every 15 minutes) to its spec at start. Without any instance running it, an approved
  applicant is never enrolled and an overdue offer keeps its `OFFER_MADE` status; accepting it is
  refused all the same. More than one instance is safe for the data: the schedule skips a run while
  the previous one is still going. The live update of an open applications screen reaches only the
  clients of the gateway that ran the job (subscriptions use an in-memory PubSub); the others see
  the new status when they reload. It connects with `DATABASE_URL`.
- **`COMPLIANCE_EXPORT_WORKER_ENABLED`** (ROV-296): runs `ComplianceExportWorkflow` on task
  queue `compliance-export`, which builds a compliance export (UDISE+, CBSE, BSEH, Shala Darpan,
  RTE, TC register, admission register) and stores it as a `COMPLIANCE_EXPORT` file. Without any
  instance running it, a requested export stays `PENDING` and is never built. An export still `PENDING` or `RUNNING` 35 minutes after it was requested (the 30-minute workflow timeout plus a margin) is marked `FAILED` with `EXPORT_TIMED_OUT` the next time that institute's exports are listed or requested. More than one instance is safe: Temporal hands each export to one worker.
  It connects with `DATABASE_URL` and runs every query as the institute being exported
  (`roviq_app` with RLS). Needs `TEMPORAL_ADDRESS` and the object storage write access the
  gateway already has.
- **`TC_ISSUANCE_WORKER_ENABLED`** (ROV-232): runs `TCIssuanceWorkflow` and
  `TCDataPopulationWorkflow` on task queue `tc-issuance` (or `TEMPORAL_TC_TASK_QUEUE`, which the
  gateway that starts them must share). They move a requested TC to department clearance, and a
  cleared one to `GENERATED`; without any instance running them, a TC stays `REQUESTED` or
  `CLEARANCE_COMPLETE` and can never be approved or issued. More than one instance is safe.
  It connects with `DATABASE_URL` and runs its queries as `roviq_app` (the TC's institute) and
  `roviq_admin`.
- **`INSTITUTE_SETUP_WORKER_ENABLED`** (ROV-232): runs `InstituteSetupWorkflow` on task queue
  `institute-setup`, which approving an institute request starts. Without any instance running it,
  an approved institute's setup never reaches `COMPLETED`. More than one instance is safe.
  It connects with `DATABASE_URL` and runs its queries as `roviq_admin`.
- **`AUDIT_PARTITION_WORKER_ENABLED`** (ROV-232): runs `auditPartitionManagement` on task queue
  `audit-maintenance` and creates or updates the `audit-partition-cron` schedule (2 AM UTC on the
  25th) at start, keeping an operator's pause. Each run creates next month's `audit_logs`
  partition, detaches partitions older than a year and checks the new one is attached. The
  gateway already creates partitions at boot and daily; only this worker enforces retention.
  It connects with `DATABASE_URL` and runs as `roviq_admin`, reaching partition DDL through the
  `SECURITY DEFINER` functions `ensure_monthly_partition` and `detach_monthly_partition`.
- **`DATA_ERASURE_EXECUTION`** (ROV-271): `enabled` lets an approved erasure request erase a student's
  data for good; unset or `disabled`, requests are recorded and rejected but never approved. Any other
  value stops the gateway at start. No file of the repository enables it outside the test stacks: it is
  switched on by a reviewed deploy change. Each process reads its own value at start: to switch it off
  for running erasures too, change it and restart every gateway. It also needs a gateway that runs the worker below.
- **`DATA_ERASURE_WORKER_ENABLED`** (ROV-172, ROV-271): runs `applyDataRetention` and `eraseStudentData` on task queue
  `data-erasure` and creates or updates the `privacy-retention-daily` schedule (21:00 UTC, overlap
  `SKIP`) at start, keeping an operator's pause. It erases data for good, and only in institutes
  that have set a retention period (`docs/features/consent-and-privacy.md` → "Retention periods").
  Without any instance running it, a set period has no effect; the schedule stays, and a run it has
  started waits and executes when a worker returns, at any hour (pause the schedule to prevent it).
  More than one instance is safe. It
  connects with `DATABASE_URL`; it lists institutes and removes file rows as `roviq_admin` and
  changes each institute's rows as `roviq_app`. Needs the object storage delete access the gateway
  already has.
- **`BILLING_WORKER_ENABLED`** (EE, ROV-295): runs the billing workflows on task queue
  `billing-automation`, among them the cleanup a reseller deletion starts (`ee/docs/billing.md` →
  "Reseller deletion"). Without any instance running it, a deleted reseller's subscriptions stay
  on that reseller and its plans and gateway configs stay `ACTIVE`. When it starts it creates or
  updates five daily Temporal schedules, 00:00 to 03:30 UTC (`ee/docs/billing.md` → "Daily
  runs"): renewal invoices, trial expiry, overdue invoices, unverified UPI payments, and
  `billing-subscription-lapse-cron`, which ends period-end cancellations and suspends an
  institute 30 days after its last subscription ended (`ee/docs/billing.md` → "Suspension by
  billing"). Without a worker no renewal invoice is issued, no trial or unpaid subscription ends
  and no institute is suspended for an ended subscription; the schedules stay, and a run they
  started waits for a worker. More than one instance is safe. The migration that adds
  `subscriptions.past_due_since` refuses a database that holds a `PAST_DUE` subscription: set
  those rows to `ACTIVE` before it runs, and the overdue run marks them again. It connects with `DATABASE_URL` and
  runs its queries as `roviq_admin`.

## Notification delivery

The notification service writes in-app notifications to Postgres and delivers email, push, SMS
and WhatsApp itself (ROV-314). It needs `TEMPORAL_ADDRESS`, and
`NOTIFICATION_WORKER_ENABLED=true` on at least one notification-service instance: that worker
runs the delivery and digest workflows on task queue `notifications`. Without it, in-app rows are
still written but no email, push or WhatsApp message is sent. Codes and temporary passwords
(email verification, impersonation OTP, welcome) do not use Temporal; they are sent at once.

Each channel needs a provider; a channel with none records every send as skipped (`no_provider`).

**WhatsApp needs the guardian's consent as well as a provider** (ROV-269, DPDP purpose-specific
consent). A guardian of the institute gets a WhatsApp message only while the latest
`consent_records` row with purpose `WHATSAPP_COMMUNICATION` is granted, for the student the
message is about (for a message that names no student: for every student linked to them). No row counts as
no consent. The row is read on every send and nothing is cached, so a withdrawal applies to the
next message. A refused send is recorded as skipped (`no_consent`) and logged with the reason
(`consent_missing` or `consent_withdrawn`) and ids only. Other channels, and recipients who are
not guardians (staff), are not gated by this consent; SMS consent (`SMS_COMMUNICATION`) is not
enforced yet.

- **Email**: `NOTIFICATION_EMAIL_PROVIDER=smtp`, `SMTP_URL` (`smtps://user:pass@host:465`) and
  `EMAIL_FROM` (`Campilot <no-reply@your-domain>`). The sending domain needs SPF and DKIM.
- **Push**: `NOTIFICATION_PUSH_PROVIDER=fcm` and `FCM_SERVICE_ACCOUNT_JSON`, the whole service
  account key JSON of the Firebase project. Tokens FCM reports as unregistered are retired.
- **SMS**: `NOTIFICATION_SMS_PROVIDER=http`. See "SMS" below. Leave it unset until the sender
  and the templates are registered; impersonation codes then cannot reach a phone.
- **WhatsApp**: `NOTIFICATION_WHATSAPP_PROVIDER=cloud`. See "WhatsApp alerts" below.
- **More than one provider**: each `NOTIFICATION_<CHANNEL>_PROVIDER` takes one name or a
  comma-separated list, first choice first (`http,log`). A send moves to the next provider only
  when the one before cannot send now (unreachable, rate limited, sender or account blocked),
  never when the message or the number was refused. Every listed provider needs its own
  settings, an unknown or repeated name stops the service at start-up, and `log` anywhere in a
  list is refused in production. An SMS provider with no registered template for a message is
  passed over for it.
- **Redis**: the notification service needs `REDIS_URL`, the same Redis as the api-gateway. The
  per-sender rate limit and the circuit breakers live there (`docs/architecture.md` →
  "Notifications"); the service does not start without it.
- **Portal addresses**: the notification service prints `<url>/login` in the sign-in details of a
  new account, from the setting of the account's portal: `INSTITUTE_PORTAL_URL` (institute users,
  ROV-315; the same value as the api-gateway's), `RESELLER_PORTAL_URL` (reseller team members) and
  `ADMIN_PORTAL_URL` (platform users). Unset, they point at the development hosts.

### Delivery canary and alerts

In the hours institutes work the notification service sends a test message (the canary, type
`DELIVERY_CANARY`) on each channel listed, through the same providers as every message
(ROV-329): by default every 15 minutes from 06:30 to 09:45, then every hour from 10:00 to 15:00,
India time, Monday to Saturday. The sixteen `notification_*` alerts in
`docker/openobserve/alerts/` page when the
canary stops reaching the provider, the provider accepts WhatsApp messages and never reports on
them, the failure rate rises, a sender is blocked, a circuit
breaker opens, events wait, the service stops, or the provider restricts an account, flags a
number or reports a changed PIN, and raise a ticket for dead letters, skipped messages, a WhatsApp
template the provider refused or changed and the provider's other notices;
[Notification delivery alerts](runbooks/notification-delivery.md) says what to check for each.

| Variable                                  | Value                                                                                                                                                                                                           |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOTIFICATION_CANARY_CHANNELS`            | The channels to test, comma-separated. Production: `EMAIL,PUSH,SMS,WHATSAPP`. Unset turns the canary off and removes its Temporal schedule                                                                      |
| `NOTIFICATION_CANARY_USER_ID`             | Required with a channel: the id of the platform user the canary is addressed to (an existing `users` row)                                                                                                       |
| `NOTIFICATION_CANARY_EMAIL`               | Required with `EMAIL`: the mailbox that receives it                                                                                                                                                             |
| `NOTIFICATION_CANARY_PHONE`               | Required with `SMS` or `WHATSAPP`: the phone in E.164 (`+91…`)                                                                                                                                                  |
| `NOTIFICATION_CANARY_WHATSAPP_CATEGORIES` | The template categories the WhatsApp canary sends, one message each: `UTILITY`, `AUTHENTICATION` or both, comma-separated. Unset: `UTILITY`                                                                     |
| `NOTIFICATION_CANARY_WINDOWS`             | When it runs in a day: windows `HH:MM-HH:MM/<minutes>`, the first and last run and the minutes between runs (at least 5), comma-separated, in order and not overlapping. Unset: `06:30-09:45/15,10:00-15:00/60` |
| `NOTIFICATION_CANARY_DAYS`                | The days it runs: `MON` to `SUN`, comma-separated. Unset: `MON,TUE,WED,THU,FRI,SAT`                                                                                                                             |
| `NOTIFICATION_CANARY_TIME_ZONE`           | The IANA time zone of the windows and days. Unset: `Asia/Kolkata`                                                                                                                                               |

The three timetable settings go to the api-gateway as well, with the same values: the admin
Monitoring page marks a canary late against the same timetable. Both apps refuse to start with a
malformed one.

The service refuses to start when a listed channel has no address or no
`NOTIFICATION_<CHANNEL>_PROVIDER`. What each channel needs besides:

- **Email**: the email provider settings above.
- **Push**: the canary user signed in on a device with notifications allowed, so that user has a
  registered device token; the canary goes to that user's own devices.
- **SMS**: the template id `DELIVERY_CANARY:<language>` in `SMS_TEMPLATE_IDS`, for the canary
  user's language. Without it every canary is skipped (`no_template`).
- **WhatsApp**: an active platform sender (admin portal, messaging senders) and the template
  `delivery_canary_v3` approved by the provider in the canary user's language. With
  `AUTHENTICATION` among the categories it also sends the sign-in code template
  (`sign_in_code_v1`) with a made-up code that opens nothing. An accepted message moves
  `notification_canary_last_success`; only the provider's delivery report moves
  `notification_canary_last_delivered` for its category. A canary is also asked for at once
  when a sender is registered or its token replaced, and when one of these two templates is
  approved.

SMS and WhatsApp are charged per message: with the default timetable 20 canaries a day on each,
Monday to Saturday.

- The canary is critical: quiet hours and consent do not apply. It is recorded in
  `notification_deliveries` with scope `platform`; it is left out of the WhatsApp and SMS usage
  reports and of every institute's delivery log, and it counts towards the platform sender's
  own daily cap but never towards an institute's share.
- The schedule `notification-delivery-canary` is created or updated when a notification service
  with `NOTIFICATION_WORKER_ENABLED=true` starts, and removed when the variable is unset. Its
  spec is Temporal calendar entries in the configured time zone; an update replaces the whole
  spec. A changed timetable reaches Temporal and the alert at the next start of the service.
- `notification_canary_missing` compares `notification_canary_last_success` with
  `notification_canary_expected_since`, the start of the second-latest run due by the timetable
  (a run counts 5 minutes after it starts). It fires when two runs in a row brought no
  success, and stays quiet between windows, overnight and on days without runs.
- **Outside the repository**: an uptime check from outside the server on `GET /api/health`
  (OpenObserve runs on the same server, so it cannot report the server down), and a paging
  route for `page` alerts. Both are configured in the providers' consoles.

## WhatsApp alerts

WhatsApp messages go out through the official business API (ROV-319), from a **sender**: a
number registered with the provider. An institute's messages use its own active sender when it
has one, else the platform's sender. When the institute's own sender cannot send now (blocked,
rate limited, unreachable), the same message goes through the platform's active sender, unless
the person stopped messages from that number or it is over its cap. Nothing is sent until a
sender exists.

**Environment**

| Variable                               | App                                              | Meaning                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOTIFICATION_WHATSAPP_PROVIDER=cloud` | notification-service                             | Turns the provider on. The four below are then required                                                                                                                                                                                                                                                                                  |
| `WHATSAPP_API_BASE_URL`                | notification-service and api-gateway             | Address of the provider's API including its version segment; a message is posted to `<base>/<number id>/messages`. The gateway uses it only to check a sender's token when the sender is registered or its token replaced, and to find the numbers a token may send from; unset there, all three are refused                             |
| `INSTITUTE_PORTAL_URL`                 | notification-service                             | Must be a public `https` address for WhatsApp: every template's button except the sign-in code's opens `<portal>/{{1}}`, and the template sync submits nothing when it is not                                                                                                                                                            |
| `WHATSAPP_APP_SECRET`                  | notification-service, and api-gateway optionally | Signs the provider's webhook calls. In the gateway, with `WHATSAPP_APP_ID`, it lets the sender form ask the provider which accounts a pasted token is for. It is as secret as a token                                                                                                                                                    |
| `WHATSAPP_APP_ID`                      | api-gateway and notification-service, optional   | The provider app's id (digits, not secret). In the notification service it names the app whose webhook subscription is kept; unset there, the app is read from the sender's number. With `WHATSAPP_APP_SECRET` set in the gateway too, the sender form finds the token's accounts by itself; without them the admin types the account id |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN`        | notification-service                             | Any long random string; sent to the provider with the webhook address (typed there by hand when `WHATSAPP_WEBHOOK_PUBLIC_URL` is not set)                                                                                                                                                                                                |
| `WHATSAPP_WEBHOOK_PUBLIC_URL`          | notification-service, optional                   | The public `https` address of `/webhooks/whatsapp`. With it the service keeps the provider's webhook subscription itself (see "Webhook"); without it the address and the fields are set by hand in the provider's dashboard                                                                                                              |
| `MESSAGING_ENCRYPTION_KEY`             | notification-service and api-gateway             | 64 hex characters (`openssl rand -hex 32`), the same value in both apps. Encrypts each sender's access token in `messaging_sender_secrets`. Losing it means registering every token again. Unless `NODE_ENV` is `development` or `test`, the gateway refuses to start without it, and both apps refuse the all-zero development key      |

**Webhook.** Route `GET` and `POST /webhooks/whatsapp` of a public host to the notification
service, and nothing else of that service. The provider's app must be subscribed, at that
address, to exactly these fields:

<!-- webhook-fields:start -->

- `messages`: delivery reports, STOP and START
- `message_template_status_update`, `template_category_update`,
  `message_template_quality_update`, `message_template_components_update`,
  `template_correct_category_detection`: the templates
- `phone_number_quality_update`: a number's quality and messaging limit
- `account_update`, `account_alerts`, `account_review_update`, `business_status_update`,
  `business_capability_update`: restrictions, warnings and limits of the account and the business
- `phone_number_name_update`: a display name was approved or rejected
- `security`: a number's two-step PIN was changed or removed
- `user_preferences`: a person stopped or resumed marketing messages

<!-- webhook-fields:end -->

Leave every other field unsubscribed: several carry people's messages and call records, which the
service has no use for. A change of a field without a handler is answered 200 and counted in
`notification_webhook_ignored` (label `field`); its value is not read, stored or logged. A handled
field in a form that cannot be read is counted there as `unparsed`, and its name logged. Every
call is checked against `WHATSAPP_APP_SECRET` over the raw body before it is parsed; a call that
fails the check gets 401 and changes nothing. The proxy must pass the body through unchanged.

**The subscription is kept by the service** when `WHATSAPP_WEBHOOK_PUBLIC_URL` is set (#682). At
the start of every template sync of an account (see "Templates" for when one runs) it reads the
app's subscription and writes it only when the address, the active flag or the set of fields
differs from the list above, then makes sure the app is subscribed to the sender's account. The
provider calls the address's verification while it saves, so the route above must already be
public. The app is `WHATSAPP_APP_ID`, or the one the sender's number reports. The outcome is in
the sync activity's result and in one log line, as code words for the app and for the account:
`subscribed`, `already_subscribed`, `not_configured`, `unreachable`, or `refused` with the
provider's error code. A refusal or an unreachable provider does not stop the template sync.

**Without that setting**, register the address and the verify token in the provider's developer
dashboard and tick the fields there by hand. Either way, look at `notification_webhook_ignored`
after a change: a field counted there is subscribed and should not be.

**Accounts and numbers.** What the provider reports about an account with a live sender, or about
one of its numbers, is kept in `messaging_account_events` (append-only; code words and numbers
only) and acted on once, however often it is repeated (an event that carries no time: once in the
hour it arrives in). When one change of a call fails, the others are still handled and the call is
answered 500, so the provider sends it again:

- A restriction of sending, a ban, a deleted or rejected account or a disabled business sets every
  sender of the account `BLOCKED` and opens their breakers. An institute's messages then go through
  the platform's sender. When the end is reported the senders stay `BLOCKED`: a platform admin
  activates them. A restriction that leaves sending alone (calls, adding numbers) is kept and
  raises a ticket.
- A number's quality and the provider's daily limit are stored on the sender. It sends up to the
  lower of `dailyCap` and the provider's limit; a higher limit never raises `dailyCap`.
- A changed or removed PIN raises an alert: nobody changes it through the product.
- A person who stops marketing messages from a number gets no template approved as marketing from
  it; every other message still reaches them.

**Templates.** A business may start a conversation only with a template approved in advance,
on the provider account of the number that sends it. The notification service registers them
itself: the workflow `WhatsAppTemplateSyncWorkflow` (one run per account at a time) submits every
template of `apps/notification-service/src/delivery/whatsapp/whatsapp-templates.ts` and the
canary's, in `en` and `hi`, that the account does not hold, and stores what the provider holds in
`messaging_templates`. It runs when a sender is registered, its token replaced or its account set,
when a platform admin presses "Sync now" on the Monitoring page (`adminSyncWhatsAppTemplates`),
and at the service's start when the code's templates changed. While a template waits for the
provider's review the run reads the provider's list again (after 2 minutes, 10 minutes, 1 hour,
6 hours, then daily twice), so a provider event that never arrives does not leave it waiting. It
never deletes or edits a template at the provider: a changed text is a new name (`…_v2`), a unit
test holds every name to its approved content, and the row of a name the code no longer defines
is marked `retired` and no longer listed or alerted on. The provider's template events keep each
row's status; an event that does not say where a template stands starts a run. A send
whose template is not `APPROVED` on the sender's account, or was approved under another
category than the one declared, is skipped as `no_template` before the provider is called.

The sign-in code (`sign_in_code_v1`, a secret type) is an **authentication** template: the
provider writes its body ("<code> is your verification code."), the line asking not to share
it, the footer saying it expires in 10 minutes and a button that copies the code, in `en` and
`hi`; only the expiry is ours. The person has not chosen an institute yet, so the code always
goes from the platform's sender: signing in with a mobile number works only once this template is
approved on the platform sender's account. Check its row on the Monitoring page after the first
sync. A number that sent STOP still gets a sign-in code: the person has just asked for it
(rule 2 below).

**Senders.** A platform admin registers a sender on the admin portal's Monitoring page
("Register a sender"): paste the access token and choose one of the numbers it may send from;
the daily cap and, for the platform's sender, the share one institute may use of it are
optional. The form calls `adminFindMessagingSenderNumbers` (a mutation, so the token travels in
the request body; rate limited by the `messagingProvider` bucket), then
`adminRegisterMessagingSender`. That mutation needs only the provider's number id and the access
token: what is not given is read from the provider. The account is the one the number belongs to
(the `WABA` entity of the number's `health_status`); the display number is the one the provider
shows for the number; the daily cap is the provider's messaging limit for the number
(`whatsapp_business_manager_messaging_limit`: `TIER_1K` is 1000, `TIER_UNLIMITED` is taken as
100000), or 250 when the provider does not say. A given account id must be the number's
(`MESSAGING_NUMBER_NOT_IN_ACCOUNT`) and a given display number the provider's
(`VALIDATION_FAILED`). Finding the numbers stores nothing. The gateway asks the provider which
accounts the token was granted (the token inspecting itself, authorised by the app's token when
`WHATSAPP_APP_ID` and `WHATSAPP_APP_SECRET` are set in the gateway, else by the token itself),
follows at most five, lists each one's numbers and leaves out an account whose templates the
token may not list; a number a live sender already uses is marked. A token granted on every
asset of the business, the usual system user token, names no account: the answer is then
`MESSAGING_ACCOUNT_ID_NEEDED`, and the form asks for the phone number id of one number (the
provider's app dashboard, WhatsApp, API setup, beside the number) and finds again with
`providerNumberId`: the gateway asks the provider which account that number belongs to and lists
that account's numbers. "I have the WhatsApp Business account id instead" sends
`providerAccountId`, which wins when both are given. Only the two WhatsApp permissions are
needed, never the business-management one.

A deployment that applies its settings with no admin signed in uses `pnpm sender:apply`
(`apps/api-gateway/src/cli/sender-apply.ts`) for the platform's sender. It runs with the API
gateway's environment, in the gateway's image as
`node dist/src/cli/sender-apply.js --number-id <id> [--account-id <id>] [--display-number <+E.164>] [--daily-cap <n>] [--institute-daily-cap <n>]`,
and reads the access token from standard input, never from an option or a variable. The number
id and the token are enough: for a new sender the account, the display number and the daily cap
that are not given come from the provider as for the mutation, and on a sender that exists a
value that is not given stays as it is stored. It registers
the sender when no sender has that number, replaces the token when the stored one differs,
updates the display number and caps when they differ, and prints one line: `registered`,
`token replaced`, `caps updated`, `unchanged`, or an error code of the table below (exit 1). The
provider check, the encryption and the template sync are the mutation's; the audit record has the
action `senderApply` and no token.

The token is encrypted on arrival, and no query returns it; it is not logged or kept in the audit
log. Before anything is stored, and when a token is replaced, the gateway checks the token with
the provider and refuses it with a code the form explains:

| Code                                      | When                                                                                                                                |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `MESSAGING_TOKEN_INVALID`                 | The provider does not accept the token at all (expired, revoked, malformed)                                                         |
| `MESSAGING_TOKEN_MISSING_PERMISSION`      | The token lacks `whatsapp_business_messaging` or `whatsapp_business_management` (`missingPermission` says which)                    |
| `MESSAGING_ACCOUNT_NOT_FOUND`             | The account id is not a WhatsApp account the token can see, for example a business id or an app id                                  |
| `MESSAGING_TOKEN_CANNOT_MANAGE_TEMPLATES` | The account is right; the token may not manage its message templates                                                                |
| `MESSAGING_PROVIDER_UNREACHABLE`          | The provider did not answer, or limited the calls                                                                                   |
| `MESSAGING_ACCOUNT_ID_NEEDED`             | The provider would not say which accounts the token is for, or named no account for the number: give a number id, or the account id |
| `MESSAGING_NUMBER_NOT_IN_ACCOUNT`         | Registering only: the number id is not one of the given account's numbers                                                           |
| `MESSAGING_NUMBER_NOT_FOUND`              | The number id is not a WhatsApp number the token can see, so its account cannot be found                                            |

`adminPauseMessagingSender`,
`adminBlockMessagingSender` and `adminActivateMessagingSender` switch a sender off and on;
`adminRotateMessagingSenderToken` replaces the token. `adminWhatsAppUsage(month)` counts the
messages each institute sent in a month by template category.

**Rules applied to every WhatsApp send**, in this order after the institute setting and consent:

1. No active sender: skipped (`no_provider`). No approved template: skipped (`no_template`).
2. The person's latest request to that number was STOP (or a Hindi equivalent): skipped
   (`opted_out`). This stops every WhatsApp message, security alerts included; those still go
   by email, push and in the app. The one exception is a code the person has just asked for (an
   authentication template, the sign-in code): it is sent. Sending START lifts it. A person who stopped marketing messages
   is refused a marketing template the same way, and nothing else. A request belongs to the number, so
   it survives the sender being removed and registered again.
3. Quiet hours, 21:00 to 07:00 in the institute's timezone: a non-critical message waits until
   07:00. Critical messages (security alerts) are sent at once.
4. The sender reached its daily cap (or the provider's lower limit) in the last 24 hours, or the institute reached its share of
   the platform's sender: a non-critical message is skipped (`sender_cap`), a critical one waits
   and tries again every hour. Platform users who may manage senders are told by email and in
   the app at 50, 60, 70, 80, 90 and 100% of either limit, each once a day (ROV-331).
5. The sender's rate: at most `messagesPerSecond` messages in any second (default 10, 1 to
   1000), and one message per person every 6 seconds. A message over it waits for a free slot
   (`rate_limited`); a sign-in code or a canary waits up to 7 seconds and is sent. Set the rate the provider allows the number, on the admin Monitoring page
   (pencil beside the sender) or through `adminUpdateMessagingSender`.
6. The sender's circuit breaker is open after repeated failures or a block: the message goes
   through the platform's sender, else waits (`provider_paused`). A sender the provider blocked
   is set `BLOCKED`; `adminActivateMessagingSender` turns it back on and clears its breaker.

Push and email go first, then WhatsApp. STOP and START are each confirmed once. A person who
writes anything else to a sender's number gets one fixed reply a day saying the number only sends alerts; the text of what they wrote is not stored.
There is no inbox.

## SMS

SMS goes out through a provider's HTTP API for registered templates (ROV-318). In India every
commercial SMS must match a template registered in advance, per language, so the service sends
a registration id and variable values, never free text. Today SMS carries only one-time codes
and the temporary password of a new account.

**Environment (notification service)**

| Variable                         | Meaning                                                                                                                                                      |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NOTIFICATION_SMS_PROVIDER=http` | Turns the provider on. The next four are then required                                                                                                       |
| `SMS_API_BASE_URL`               | Address of the provider's API; a message is posted to `<base>/flow`                                                                                          |
| `SMS_API_KEY`                    | The provider's key, sent in the `authkey` header                                                                                                             |
| `SMS_TEMPLATE_IDS`               | A JSON object from `<TEMPLATE_KEY>:<language>` to the provider's id of that registered template, for example `{"USER_WELCOME:en":"…","USER_WELCOME:hi":"…"}` |
| `SMS_WEBHOOK_SECRET`             | At least 32 random characters (`openssl rand -hex 32`); part of the delivery-report address                                                                  |
| `SMS_SENDER_ID`                  | Optional: the registered sender header, when the provider's template does not fix it                                                                         |

**Templates.** Register each template in `apps/notification-service/src/delivery/sms/sms-templates.ts`
(the definitions sit in `apps/notification-service/src/types/secret.types.ts`) with exactly the
text written there, in `en` and `hi`, replacing `{{1}}`, `{{2}}`, … by the registry's variable
marker, and create the provider's template with variables named `var1`, `var2`, … in the same
order. A type or language with no id in `SMS_TEMPLATE_IDS` is recorded as skipped
(`no_template`). No template carries a web address.

**Variables.** A value longer than 30 characters is shortened and ends in `..`. A code, a
password or a username is never shortened: when one does not fit, the message is recorded as
failed (`SMS_VARIABLE_TOO_LONG`) and nothing is sent.

**Delivery reports.** Register `POST https://<public host>/webhooks/sms/<SMS_WEBHOOK_SECRET>`
with the provider and route that path to the notification service. The provider cannot sign
its calls, so the secret in the address is the only check: a call without it gets 401 and
changes nothing. The request log replaces that part of the address. A report can only add a
`DELIVERED` or `FAILED` row to a message the service sent; the institute comes from that
message, never from the report. Where the proxy can, also allow only the provider's addresses.

**Usage.** `adminSmsUsage(month)` counts the SMS each institute sent in a month, by type.

## Identity numbers

| Variable                  | Read by     | Value                                                                                                                                                                                                                                                                               |
| ------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IDENTITY_ENCRYPTION_KEY` | api-gateway | 64 hex characters (`openssl rand -hex 32`). Encrypts Aadhaar and PAN numbers, and a key derived from it makes the fingerprints that find duplicates. Unless `NODE_ENV` is `development` or `test`, the gateway refuses to start without it and refuses the all-zero development key |

Losing the key loses every stored Aadhaar and PAN number. Changing it makes them unreadable and stops
duplicates from being found.

Each encrypted number carries the version of the key that sealed it (`user_identifiers.key_version`).
The gateway knows version 1 only and refuses another; key rotation is not built. An encrypted number
opens with its own institute, person, type and key version only, so a row copied to another institute
or person cannot be read.

Nothing is in production yet, so a database whose `user_identifiers` rows stop a migration is reset.
Stop the old API before the new one takes writes, and do not roll the API back behind this migration:
an API from before it cannot add an Aadhaar or PAN number or remove any number, and one it replaces is
stored without the binding and cannot be opened.

## Documents and addresses

Each document and address row names its institute. Nothing is in production yet, so a database whose
old rows stop that migration is reset; the query its message names is not kept for that reason.
Migrate and start the API together: an API from before the migration can no longer save a document,
and its erasure of documents fails.

## PDF generation

Transfer certificates and other certificates are rendered inside the api-gateway with Typst
(`@myriaddreamin/typst-ts-node-compiler`). No browser or system binary is needed.

- The package ships one native binary per platform as an optional dependency. The image must
  be installed on the platform it runs on (`pnpm install` inside the image), not copied from a
  different one.
- Fonts are in the build output at `dist/apps/api-gateway/src/assets/fonts` (Noto Sans and Noto
  Sans Devanagari). Text in a script without a font is refused with `PDF_UNSUPPORTED_SCRIPT`
  instead of being printed as boxes; to add a script see `apps/api-gateway/src/assets/fonts/README.md`.
- `INSTITUTE_PORTAL_URL` must be the public address of the institute portal
  (`https://app.roviq.com`). It is printed in the QR code of every transfer certificate as
  `<url>/verify/tc/<token>`. A certificate printed with the wrong address cannot be fixed later.
- The page `/verify/tc/<token>` and the `verifyTC` query are public on purpose.

## Reverse proxy and request limits

- **`TRUST_PROXY_HOPS`** on the api-gateway: the number of reverse proxies between the client and the API (1 for a single proxy; `docker/compose.staging.yaml` sets it). Without it the API records the proxy's address for every session, audit row and impersonation record, and counts every client's requests in one bucket. Set the real count and no more: each extra hop believes one more entry of `X-Forwarded-For`, which a client can write itself. The proxy must set `X-Forwarded-For` (append, not pass through a client's value as the only entry).
- **Request limits** need nothing set: the defaults are the production values (`docs/auth.md` → "Request limits"). Leave `RATE_LIMIT_MULTIPLIER` unset. `GRAPHQL_MAX_DEPTH`, `GRAPHQL_MAX_FIELDS` and `GRAPHQL_MAX_ROOT_FIELDS` change the size limits of one operation.
- **Health routes** (`/api/health`, `/api/health/ready`) answer a status only; an uptime check reads the status code.

## Redis

Redis is on the request path for access control, not only for caching:

- `ResellerAccessGuard` (ROV-97) reads `auth:reseller-access:<id>` on every reseller-scope request, and suspension writes a block marker there. If Redis is unreachable these requests fail rather than skip the check.
- The same guard reads `auth:reseller-member-access:<membershipId>` (ROV-185). A role change, a deactivation and a tier change write the role the member's tokens must carry (or `blocked`) there for 11 minutes, one minute longer than a reseller access token lives. If the key is lost early, a token issued before the change keeps its old role until it expires (at most 10 minutes); refresh tokens are unaffected because the database checks the membership.
- `ImpersonationSessionGuard` reads `impersonation-session:<id>` and its tombstone on every impersonated request.
- `InstituteAccessGuard` reads `auth:institute-access:<id>` on every institute-scope request; a status change or delete writes a block marker there.
- `TokenVersionGuard` reads `auth:token-version:<userId>` on every authenticated request. A password change writes the new version there, which ends the access tokens issued before it at once. If the key is lost the guard reads `users.token_version` from the database, so nothing is let through wrongly.
- One-time impersonation codes, impersonation OTP requests, pending email verification codes and ws-tickets live only in Redis.
- The notification service keeps each sender's rate count and every circuit breaker in Redis (`notification:*` keys). While Redis is unreachable it sends nothing: workflow sends are retried by Temporal, codes and temporary passwords sent at once fail.

Plan Redis availability with that in mind; a Redis outage blocks every signed-in request.

## Internal services

Redis, NATS and Temporal are reached only by the stack's own containers, and each asks who is calling:

- **Redis** needs a password: `REDIS_URL=redis://:<password>@redis:6379`. One password for both backend apps: they share key names through the `REDIS_KEYS` registry, so per-app ACL users would need a key prefix per app first.
- **NATS** has one user per service (`docker/nats.conf`): `gateway` for the api-gateway and `notifications` for the notification service. The user and password go in the URL, `NATS_URL=nats://gateway:<password>@nats:4222`; `natsServerOptions()` from `@roviq/nats-jetstream` splits them out, because the NATS client reads no credentials from a URL. A password must hold at least one letter: the server reads an all-digit value in its config as a number and refuses to start. Both users may use every subject: each app creates streams and consumers at start, so subject permissions need a consumer-by-consumer list first.
- **Temporal** has no client sign-in in this setup (the server offers mutual TLS or a signed-token authorizer, not a password). It sits on a network that only its clients join, and it connects to PostgreSQL as its own role, `roviq_temporal`, which owns the `temporal` and `temporal_visibility` databases and nothing else. `docker/temporal-db.sh` creates that role and hands the two databases to it before Temporal starts, on every start. The workflow console has no sign-in of its own and publishes no port.
- **NATS monitoring** (`:8222`) has no sign-in; outside the development stacks it listens inside the NATS container only, for the health check.

`pnpm check:internal-service-auth` (in the pre-push gate, after the e2e stack is up) connects to the e2e Redis and NATS without credentials and expects a refusal, and signs in to PostgreSQL as `roviq_temporal` and expects to read nothing of the application's tables.

The stack's networks follow the same rule (`docker/compose.app.yaml` → "Networks by need"): `backplane` for the data services, Temporal and the two backend apps, and `workflow` for Temporal and its console, which therefore reaches nothing else. The web app joins neither: it reaches the API through the API's public address. There are two, not one per service, because a Docker host has a limited number of network address ranges; a host that runs many stacks may need `default-address-pools` in the Docker daemon's configuration before a stack with more networks starts.

## Containers and images

- The three apps run as an unprivileged user with every Linux capability dropped, `no-new-privileges`, a read-only root file system and `/tmp` in memory; PDF generation is the only thing that writes, and it writes there. Each has a memory, CPU and process limit and a health check (`docker/compose.app.yaml`). The limits are starting values: watch them on the first real load.
- PostgreSQL and Redis keep the few capabilities their entrypoints need to hand the data folder to their own user; the other infrastructure containers drop all of them.
- The api-gateway and notification-service images are built from a production-only install of the root package alone (`pnpm install --prod --filter roviq --fail-if-no-match`, stage `prod-deps` in `docker/Dockerfile.backend`): no test runner, bundler, type checker, browser or web app package. A package an app loads at run time must therefore be in the root `dependencies`, not `devDependencies` or another project's manifest (`docs/architecture.md` → "Libraries"). Both images copy that `node_modules` before the app's own build output, so the two share one dependency layer and a code-only change rebuilds and uploads only the small layers above it. The migrator image keeps the full install: it runs `drizzle-kit` and TypeScript scripts, as a one-shot job with no open port.
- The Node base image is pinned by digest in both Dockerfiles (`NODE_IMAGE`); the comment beside it says how to move it. GitHub workflow actions are pinned by commit, with the tag in a comment.

## Impersonation OTP delivery

Reseller impersonation (and platform impersonation into an institute that requires consent) sends a 6-digit code to the institute admin's primary phone through the notification service (`NOTIFICATION.auth.security`). An institute whose admin has no primary phone cannot be impersonated by a reseller: the request is refused with `IMPERSONATION_CONSENT_UNAVAILABLE`. Make sure institute admins have a primary phone on file, and that the notification service's SMS channel is configured.

## Demo account for app review

App stores review the mobile app by signing in with an account the publisher supplies. `pnpm review:create` (`scripts/review-account-create.ts`) makes one, beside `pnpm admin:create`: in one transaction, on a database that has the essential seed, it creates "Demo Institute" (slug `demo-institute-app-review`, marked as a demo) under the built-in reseller, with the current academic year, Class 6 and Class 7 with sections A and B, ten made-up students per section (no phone number; addresses on `example.com`; their accounts cannot sign in), five subjects, an active timetable running every day of the week (a reviewer may try the app on any day), in which the teacher has every teaching period, marked attendance for the three days before the run, two finished class tests (locked, six and three weeks before the unit test, a paper in each of the teacher's two subjects per section with every student's marks, so exam progress has something to draw), and a unit test open for marks entry with one paper per section. The teacher has the class teacher role and the username you give.

Run it in the migrator container, as `admin:create` runs, with the password file on a mounted host folder:

```bash
docker compose … run --rm -T -w /app -v /srv/roviq-review:/review migrator \
  pnpm run --silent review:create --username <roviq id> --password-file /review/teacher-password
```

- The password is 32 random characters from `node:crypto`, with no change required at sign-in. It is written only to `--password-file`, created with mode 600; the command prints and logs no password. An existing file is never overwritten, and the command refuses to run without `--password-file`.
- Run again, it changes nothing and says so (the file is left as it was).
- `--rotate-password` gives the teacher a new password, ends every session the old one opened (its refresh tokens are revoked and the token version raised), and replaces the file in one rename once the database has committed. An access token already issued stays usable until the gateway's token version cache expires (60 seconds).
- `--refresh-data` completes a demo institute made by an older release with the demo data added since (today the class tests, each added only when no exam of its name exists), in one transaction, and says what it added; run again, it adds nothing. It reads and writes no password and needs neither `--username` nor `--password-file` (both are accepted and left alone). Without a demo institute it refuses and creates nothing.
- Give the reviewer the username and the file's content through the store's review form, never by e-mail or chat.

## Sandbox institute

The sandbox institute is where the team tries features, real messages and the mobile build on the live system; nobody experiments on the demo institute. `pnpm sandbox:create` (`scripts/sandbox-institute-create.ts`) creates "Sandbox Institute" (slug `sandbox-institute-test-only`, code `SANDBOX-TEST`, marked as a test institute) under the built-in reseller, in one transaction, on a database that has the essential seed: the current academic year, Class 6 and Class 7 with sections A and B, five subjects, an active timetable, ten made-up students per section, each with a made-up guardian (phone numbers `+91 90000…`, never on the allow-list), and one account per institute role (`sandbox-institute-admin`, `sandbox-principal`, `sandbox-class-teacher`, `sandbox-admin-clerk`, `sandbox-parent`, `sandbox-student` and the rest: the list is `SANDBOX_ROLES` in `libs/database/src/seed/sandbox/data.ts`). The accounts share one password.

```bash
docker compose … run --rm -T -w /app -v <host folder>:/sandbox migrator \
  pnpm run --silent sandbox:create --password-file /sandbox/sandbox-password
```

- The password is 32 random characters, written only to `--password-file` (mode 600, never overwritten). Without the option it is printed once, and only when the output is a terminal; it is never logged.
- Run again, it changes nothing and says so.
- `--reset` starts the experiments clean: in one transaction it soft-deletes the institute (its slug gets a `-retired-…` suffix), its memberships and its made-up people, revokes its sessions, and builds a new sandbox institute for the same accounts and password. Nothing is hard-deleted: history tables are append-only, and usernames and some unique keys hold across deleted rows, so the data cannot be rebuilt inside the old institute. It refuses an institute that is not a test institute under the built-in reseller with the sandbox code. An access token already issued stays usable until it expires.
- A test institute (`institutes.is_demo`: the sandbox and the demo institute) is never billed: a paid plan, a change to one and an invoice are refused with `TEST_INSTITUTE_NOT_BILLED`, and renewals move its period without an invoice (`ee/docs/billing.md`). Institute counts on the platform and reseller dashboards leave it out.
- **Messages to a test institute** reach only the addresses in two notification-service settings, comma-separated: `SANDBOX_ALLOWED_PHONES` (`+<country code><number>`) and `SANDBOX_ALLOWED_EMAILS`. Every other send, on every channel and including sign-in codes for the institute's accounts, is recorded as skipped (`sandbox_not_allowed`) and never reaches a provider; a push goes out only when the recipient's own phone or e-mail is on a list. Unset or empty, nothing is delivered for a test institute. A malformed value stops the service at start-up. Real institutes are not affected.

## Staging

A staging host runs the production images as one long-lived stack behind a reverse proxy that it
shares with other sites (ROV-337). The repository holds what does not depend on the host:

| File                                                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker/compose.staging.yaml`                                 | Override of `docker/compose.app.yaml`: no published port (the metrics store is bound to `127.0.0.1`; the workflow console publishes none), pinned infrastructure images, bounded logs, persistent volumes for the object store and NATS, a mail catcher with its own sign-in, and the web app, the API, object storage and the mail catcher on the proxy's external network as `roviq-lab-web`, `roviq-lab-api`, `roviq-lab-storage` and `roviq-lab-mail`                                                                                                                                                                                                                                           |
| `docker/compose.staging-external-store.yaml`                  | Added after `compose.staging.yaml` when `STAGING_OBJECT_STORE=external`: the in-stack object store is not started and the gateway and the migrator take every `S3_*` value from the env file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `scripts/staging/staging-deploy.sh <ref>`                     | Exports the commit with `git archive`, builds its four images (tagged with the commit), backs up, starts the infrastructure, sets the runtime role's password, runs `pnpm storage:check` against an external store (before the migration, so a failing store changes nothing), `drizzle-kit migrate`, the essential seed, `pnpm storage:init` (in-stack store only) and `pnpm admin:create`, starts the apps and checks the API health and the three portals through their public names. A failure after the migration starts the previous release's apps again                                                                                                                                     |
| `scripts/staging/staging-backup.sh`                           | While the apps run, dumps the `roviq`, `temporal` and `temporal_visibility` databases and the roles and archives the in-stack object store (an external store keeps its own versions and is not copied), each encrypted to the OpenPGP public key file named by `STAGING_BACKUP_PUBLIC_KEY`; writes a manifest of the release, the object store mode and its image ids; removes backups older than `STAGING_BACKUP_KEEP_DAYS`. Each dump is one consistent snapshot of its database; the dumps are taken one after another, so across databases they can differ by a few seconds of changes. With `--keep-stopped` (the deploy, before it migrates) the apps are stopped first and the set is exact |
| `scripts/staging/staging-restore.sh <backup>`                 | Restores a backup into a separate project with fresh volumes and a private network, and checks the restored API (`--remove` deletes the drill). An encrypted backup is decrypted with the private key in the keyring of whoever runs the drill, or with the key file named by `STAGING_BACKUP_PRIVATE_KEY_FILE`; a backup from before encryption is read as it is. The store mode comes from the backup's manifest, not the env file; a backup taken with an external store is restored as databases only: apps started there would share the live buckets, and the restored file sweeper could delete objects the live stack still uses                                                            |
| `scripts/create-platform-admin.ts` (`pnpm admin:create`)      | Creates the first platform admin on a database that has only the essential seed, with a random password that must be changed at first sign-in, printed once or, with `--password-file <path>`, written only to that file (mode 600, never overwritten); does nothing once a platform admin exists                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scripts/review-account-create.ts` (`pnpm review:create`)     | The demo institute and teacher account for app store review; see "Demo account for app review"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `scripts/sandbox-institute-create.ts` (`pnpm sandbox:create`) | The sandbox institute for experiments on the live system; see "Sandbox institute"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Every script reads the env file named by `STAGING_ENV_FILE`. Besides the app secrets, it sets
`STAGING_PROJECT`, `STAGING_STATE_DIR` (releases, backups, the copied scripts, `init-db.sh` and the
first admin's password file), `STAGING_IMAGE_PREFIX`, `STAGING_PROXY_NETWORK`, `STAGING_CA_CERT`
(the certificate authority of the proxy's certificate, trusted by the web app's server side),
`STAGING_API_URL`, `STAGING_WEB_HOSTS`, `STAGING_ADMIN_USERNAME`, `STAGING_ADMIN_EMAIL`,
`STAGING_MAIL_UI_AUTH`, `STAGING_METRICS_PORT`, the credentials of the internal services
(`REDIS_PASSWORD`, `NATS_GATEWAY_PASSWORD`, `NATS_NOTIFICATIONS_PASSWORD`, `TEMPORAL_DB_PASSWORD`;
see "Internal services") and `STAGING_BACKUP_PUBLIC_KEY`. The deploy script checks that these are
set, and that the new release's compose files render, before it stops anything.

**Backups and their key.** The private half of the backup key is not on the staging host: a copy
of the backup folder is useless without it, and so is the host's own copy. Keep the private key
where the restore drill can borrow it, and copy each backup folder to another machine: nothing in
the repository does that copy. The manifest is the one file left readable; it holds the release,
the time and image ids.

**The workflow console** (`temporal-ui`) publishes no port. To use it, forward a port for the
session (`docker run --rm --network <project>_workflow -p 127.0.0.1:<port>:8080 alpine/socat
TCP-LISTEN:8080,fork TCP:temporal-ui:8080`) or put it behind the reverse proxy with a sign-in.
`STAGING_OBJECT_STORE` is `in-stack` (the default: RustFS in the stack) or `external`; with
`external` the env file also holds all eight `S3_*` values of the store, whose buckets are set up as
in "Object storage" above. To switch a running staging stack to an external store:

1. Deploy a release that has `docker/compose.staging-external-store.yaml` with the store still
   `in-stack`. The deploy script refuses a switch whose previous release lacks that file, because
   its backup and rollback would not understand the external mode.
2. Copy any objects that must survive into the external buckets yourself: nothing copies them, and
   backups taken after the switch hold no objects.
3. Set `STAGING_OBJECT_STORE=external` and the eight `S3_*` values, then deploy again.

The in-stack store's container and its volume are left running after the switch. Once the stack
works on the external store, remove them: `docker rm -f <project>-object-storage-1`, then
`docker volume rm <project>_roviq-objects`. The last backup taken before the switch keeps the
store's files (`objects.tar.gz`) for as long as that backup is kept.

What staging shows about any environment:

- **`NEXT_PUBLIC_*` values are build arguments** of `docker/Dockerfile.web`; the deploy script
  passes `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_INSTITUTE_URL` and `NEXT_PUBLIC_ROVIQ_EE`.
- **The web app needs `HOSTNAME=0.0.0.0`** when it shares more than one network: Next.js binds to
  `HOSTNAME`, which Docker sets to the container id.
- **The API needs `DATABASE_URL_AUDIT`, `BILLING_ENCRYPTION_KEY` and `IDENTITY_ENCRYPTION_KEY`** at
  start, the last one not all zeros ([identity numbers](#identity-numbers)). `DATABASE_URL_AUDIT` logs in as `roviq_audit_writer`; the deploy script sets its password.
- **The notification service refuses the `log` provider in production mode.** A channel with no
  real provider is left unset, which turns it off.
- **The restored stack sends no real messages** only because SMS, WhatsApp and push are off and
  e-mail goes to the stack's own mail catcher. A staging that turns a real provider on needs the
  restore drill to turn it off.
