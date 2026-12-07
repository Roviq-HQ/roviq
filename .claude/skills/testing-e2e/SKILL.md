---

name: testing-e2e
description: Use when writing, modifying, or reviewing E2E API tests (*.api-e2e.spec.ts) — Vitest against the running e2e stack: the gql() helper, auth helpers, seed data, subscriptions, Temporal workflows, payment webhooks, Mailpit email, and forbidden patterns
---

# E2E API Test Rules

## What this skill covers

Vitest `*.api-e2e.spec.ts` tests that run against a **fully running external stack** — api-gateway, postgres, redis, nats, temporal, notification-service, mailpit, object storage (RustFS). Nothing is in-process, nothing is mocked. The test is a pure external HTTP / graphql-ws client.

Shared conventions: `testing-unit` skill. Tenant isolation, abilities and SQL are proven in integration specs; an E2E spec proves that the pieces work together across services (a workflow runs, an email arrives, a subscription fires).

## File location & naming

- Specs: `e2e/api-gateway-e2e/src/{domain}.api-e2e.spec.ts` — one file per domain or cross-cutting concern.
- Helpers: `e2e/api-gateway-e2e/src/helpers/` (`auth.ts`, `gql-client.ts`, `ws-client.ts`, `webhook.ts`, `mailpit.ts`).
- Shared fixtures: `e2e/shared/` — cross-cutting assets reused by Vitest E2E and Playwright.

## Running

```bash
pnpm test:e2e:api      # rebuilds the e2e backend if it changed, re-seeds, runs the suite
```

- The e2e backend is a fixed build with no watcher. `pnpm test:e2e:api` and `pnpm ci:check` rebuild and re-seed it themselves; before any other run, and after a backend change, run `pnpm e2e:up`. Never call `docker compose … up` directly.
- The suite needs a fresh seed. Running `vitest run --project e2e-api` a second time on a used stack gives dozens of false failures ("Institute is not active").
- One run takes about five minutes: run it once at the end, with the output saved to a file. While working, run your one spec file right after `pnpm e2e:up`.
- The stack is this instance's own (`roviq_test`, Temporal, Mailpit, notification-service).

> Ports and URLs here are the instance 0 (main checkout) values. In a parallel dev instance each is shifted by `slot × 20`; run `pnpm instance:ports` to see yours. See `docs/infrastructure.md` → "Parallel dev instances".
> The Compose project is `roviq-e2e` in instance 0 and `roviq-e2e-<slot>` otherwise, so container and volume names change with it. Never hardcode a port, project or container name in a spec or helper: derive it from `E2E_API_PORT`, `E2E_POSTGRES_PORT`, `E2E_NATS_PORT`, `E2E_WEB_PORT` or `ROVIQ_E2E_COMPOSE_PROJECT` with the instance 0 value as the default.

## Making GraphQL requests

Use `gql<T>(query, variables?, token?)` from `./helpers/gql-client`. It POSTs raw `fetch` to `process.env.API_URL || 'http://localhost:3004/api/graphql'` and returns `FormattedExecutionResult<T>`. **Always** assert `res.errors` is undefined before reading `res.data`, because GraphQL reports field-level failures in `errors` with `data` partially populated.

```typescript
import assert from 'node:assert';
import { EmploymentType, Gender } from '@roviq/common-types';
import { beforeAll, describe, expect, it } from 'vitest';

import { loginAsInstituteAdmin } from './helpers/auth';
import { gql } from './helpers/gql-client';

interface StaffNode {
  id: string;
  employeeId: string;
  designation: string | null;
}

describe('Staff E2E', () => {
  let accessToken: string;

  beforeAll(async () => {
    ({ accessToken } = await loginAsInstituteAdmin());
  });

  it('createStaffMember generates employeeId via tenant_sequences', async () => {
    const res = await gql<{ createStaffMember: StaffNode }>(
      `mutation Create($input: CreateStaffInput!) {
        createStaffMember(input: $input) { id employeeId designation }
      }`,
      {
        input: {
          firstName: { en: 'Rajesh' },
          lastName: { en: 'Sharma' },
          gender: Gender.MALE,
          designation: 'PGT Physics',
          employmentType: EmploymentType.REGULAR,
        },
      },
      accessToken,
    );
    expect(res.errors).toBeUndefined();
    const staff = res.data?.createStaffMember;
    assert(staff);
    expect(staff.employeeId).toBeTruthy();
  });
});
```

Pass credentials and IDs via `variables` — never string-interpolate them into the query.

## Auth helpers

All live in `./helpers/auth` and read credentials from `E2E_USERS` (`e2e/shared/seed-fixtures.ts`).

| Helper                                      | Returns                                               | Login path                                                                                                                                                         |
| ------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loginAsInstituteAdmin(instituteIndex = 0)` | `{ accessToken, refreshToken, tenantId }`             | Two-step: `instituteLogin` → `selectInstitute` (admin is multi-institute)                                                                                          |
| `loginAsInstituteAdminSecondInstitute()`    | `{ accessToken, tenantId }`                           | Same, but selects index `1` — use for cross-tenant / RLS tests                                                                                                     |
| `loginAsPlatformAdmin()`                    | `{ accessToken, refreshToken }`                       | `adminLogin`                                                                                                                                                       |
| `loginAsReseller()`                         | `{ accessToken, refreshToken }`                       | `resellerLogin`                                                                                                                                                    |
| `loginAsTeacher()`                          | `{ accessToken, refreshToken }`                       | `instituteLogin` (single-institute, direct tokens)                                                                                                                 |
| `loginAsStudent()`                          | `{ accessToken, refreshToken, userId }`               | `instituteLogin`                                                                                                                                                   |
| `loginAsGuardian()`                         | `{ accessToken, refreshToken, userId, membershipId }` | `instituteLogin` — `membershipId` is sourced from `SEED.GUARDIAN_USER.membershipId` so consent mutations that resolve the guardian profile off the membership work |

Helpers unwrap GraphQL errors internally — if login returns errors or empty data, they throw a descriptive message instead of silently returning `undefined` tokens.

## Seed data

```typescript
import { SEED, SEED_IDS } from '../../shared/seed-fixtures';
```

`e2e/shared/seed-fixtures.ts` is the single source (`SEED`, `SEED_IDS`, `E2E_USERS`, `SEED_PEOPLE`). Read the file for the current keys; the main ones:

- `INSTITUTE_1`, `INSTITUTE_2` — `{ id, name, nameHi }`
- `ADMIN_USER`, `TEACHER_USER`, `STUDENT_USER` — `{ id, username }`
- `GUARDIAN_USER` — `{ id, username, membershipId }` (membership is required by consent + guardian-scoped resolvers)
- `STUDENT_PROFILE_1`, `GUARDIAN_PROFILE_1` — `{ id }`
- `ACADEMIC_YEAR_INST1`, `ACADEMIC_YEAR_INST2` — `{ id }`
- `RESELLER`, `RESELLER_2` — `{ id, name }`; `RESELLER_2` also has `instituteId` and shares no account with `RESELLER`

Never hardcode UUIDs or names in a test. A new seeded entity is added to `e2e/shared/seed-fixtures.ts` and the seed script in the same change.

## Subscriptions

Subscriptions go through `subscribeOnce<T>(query, variables, token, timeoutMs = 5000)` in `./helpers/ws-client`. It handles the ws-ticket exchange transparently: the server rejects `Authorization` on `connection_init` and instead expects a single-use ticket fetched from `GET /api/auth/ws-ticket` with the bearer token. The helper does this for you.

Rules:

1. **Subscribe BEFORE mutating.** The iterator is only registered with pubSub after `connection_init` resolves — if the mutation fires first, the event is missed.
2. **Wait ~200ms after subscribing** before triggering the mutation. This lets `connection_init` round-trip and the subscription register server-side. This is the **only** fixed delay sanctioned in E2E specs.
3. **Select `__typename` when the emitter payload lacks model fields.** Some subscriptions declare `@Subscription(() => InstituteModel)` but the pubSub payload is `{ instituteId, changedFields }` — no `id`. Selecting `__typename` is safe because it resolves to the static type name without running field resolvers. Selecting `id` in that case will throw a null-field error at delivery time and the test will fail.
4. **Negative path = short timeout.** Cross-tenant / cross-scope isolation tests pass a shorter timeout (e.g. `2_500`) and `await expect(eventPromise).rejects.toThrow(/Subscription timeout/)`.
5. **Two owners: prove delivery too.** A timeout alone also passes when the feed never opened. With an event of the subscriber's own at hand, use `collectEvents`: wait for an own event, send the other owner's, then wait for two more own events and compare everything received (`subscriptions-scope.api-e2e.spec.ts` → "Two resellers"). The seed's second reseller is `E2E_USERS.RESELLER_2` / `SEED.RESELLER_2`.

Real subscription names (spot-checked against `@Subscription(` in `apps/` and `ee/`):

- Institute scope: `instituteConfigUpdated`, `instituteBrandingUpdated`, `instituteUpdated`, `instituteSetupProgress`, `enquiryCreated`, `applicationStatusChanged`, `studentUpdated`, `studentsInTenantUpdated`, `groupMembershipResolved`
- Reseller scope: `resellerInstituteCreated`, `resellerInstituteStatusChanged`, `resellerInstituteSetupProgress`
- Platform scope: `adminInstituteApprovalRequested`, `adminInstituteCreated`
- Billing (institute): `mySubscriptionStatusChanged`, `myInvoiceGenerated`, `myPaymentStatusChanged`
- Billing (reseller): `resellerInvoiceGenerated`, `resellerPaymentReceived`, `resellerPaymentStatusChanged`, `resellerSubscriptionChanged` (payload is ids only, e.g. `{ invoiceId tenantId }`; see `billing-realtime.api-e2e.spec.ts`)

```typescript
import { subscribeOnce } from './helpers/ws-client';

it('instituteConfigUpdated fires after updateInstituteConfig', async () => {
  type Envelope = { instituteConfigUpdated: { __typename: string } };
  const eventPromise = subscribeOnce<Envelope>(
    `subscription { instituteConfigUpdated { __typename } }`,
    {},
    accessToken,
  );

  await new Promise((r) => setTimeout(r, 200)); // connection_init warm-up

  const res = await gql(
    `mutation { updateInstituteConfig(input: { attendanceType: "LECTURE_WISE" }) { id } }`,
    undefined,
    accessToken,
  );
  if (res.errors) throw new Error(JSON.stringify(res.errors));

  const event = await eventPromise;
  expect(event.instituteConfigUpdated.__typename).toBe('InstituteModel');
});
```

## Temporal-backed workflows

`StudentAdmissionWorkflow` runs in the e2e stack (the api-gateway sets `STUDENT_ADMISSION_WORKER_ENABLED`), so admission specs assert the real `ENROLLED` outcome — subscribe to `applicationStatusChanged` before `approveApplication` and await the event. `BulkStudentImportWorkflow` runs there too (`STUDENT_IMPORT_WORKER_ENABLED`): `student-bulk-import.api-e2e.spec.ts` polls `bulkImportProgress` until `COMPLETED`. `ComplianceExportWorkflow` runs there too (`COMPLIANCE_EXPORT_WORKER_ENABLED`): `compliance-export.api-e2e.spec.ts` polls `adminListExportReports` until `COMPLETED`. `TCIssuanceWorkflow` runs there too (`TC_ISSUANCE_WORKER_ENABLED`): `certificate.api-e2e.spec.ts` polls `getTCDetails` until `GENERATED`, then approves and issues. `InstituteSetupWorkflow` runs there too (`INSTITUTE_SETUP_WORKER_ENABLED`): `institute-reseller.api-e2e.spec.ts` approves a request and waits with `waitForSetupComplete`. Poll with `vi.waitFor(fn, { timeout, interval })` or an existing bounded helper; never assert a post-workflow state straight after the mutation.

## Payment webhook simulation

`simulatePaymentWebhook(options)` in `./helpers/webhook` POSTs a signed body to `POST /api/webhooks/{razorpay|cashfree}/:resellerId`. No real gateway is involved. Options:

```typescript
await simulatePaymentWebhook({
  resellerId: SEED_IDS.RESELLER_DIRECT,
  invoiceId,
  tenantId,
  amountPaise: 99900,
  status: 'captured', // 'captured' | 'failed' | 'refunded'
  gatewayPaymentId: 'pay_test_123',
  gateway: 'razorpay', // default — or 'cashfree'
});
```

HMAC secret defaults to `process.env.RAZORPAY_WEBHOOK_SECRET` / `CASHFREE_WEBHOOK_SECRET` and must match the api-gateway's running config. The helper returns `{ status, body }` — assert `status === 200|201` before asserting on GraphQL-visible side effects.

## Email (Mailpit)

The notification service sends every email to the e2e Mailpit. `./helpers/mailpit` exposes `waitForEmail(address, subjectPart, timeoutMs)`, which polls the Mailpit API on `E2E_MAILPIT_API_PORT` (slot 0: 8026) and returns `{ subject, text }`. `must-change-password.api-e2e.spec.ts` reads the first admin's temporary password this way. Push, SMS and WhatsApp use the `log` provider in e2e, so nothing can be read back from them; assert on `notification_deliveries` instead. In-app notifications are asserted through the inbox API (`notifications` and `notificationUnreadCount` queries), as `notifications.api-e2e.spec.ts` does.

## Enums — always UPPER_SNAKE from `@roviq/common-types`

```typescript
import { Gender, EmploymentType } from '@roviq/common-types';

gender: Gender.MALE,              // not 'male' or 'female'
employmentType: EmploymentType.REGULAR,
```

Always import the enum; never type the string. Values that are adapter literals (webhook `status: 'captured'`) are not GraphQL enums and stay as strings.

## i18nText fields

Backend fields declared with `@Field(() => I18nTextScalar)` accept a JSONB object and return JSONB. Pass `{ en: 'Value' }` (other locales optional; `en` is required by `i18nTextSchema`):

```typescript
input: { firstName: { en: 'Rajesh' }, lastName: { en: 'Sharma' } }
```

Plain-string fields (`description`, `designation`, `department`, group `name`) are not i18nText — pass a bare string.

## Per-domain minimum coverage

When adding a new domain spec, cover at minimum:

1. **CRUD happy path** — create, read, update, soft-delete as applicable.
2. **Auth rejection** — unauthenticated request returns `UNAUTHENTICATED`.
3. **Scope rejection** — wrong-scope token returns `FORBIDDEN`.
4. **Tenant isolation** — verify via `loginAsInstituteAdminSecondInstitute()` that tenant A cannot see tenant B's data.
5. **Error paths** — duplicate, not found, validation error.
6. **Lifecycle / state machine** — valid and invalid transitions, if the domain has one.
7. **Subscription coverage** — if the domain emits events, subscribe before the mutation and assert delivery + filter (same-scope fan-out, cross-tenant no-leak).

Cross-scope rejection and cross-tenant isolation that are already covered by the integration suite do not need duplication in E2E — the file docstring should call that out.

## Forbidden patterns

- **No workarounds** ([NWKRD]). If a mutation emits an incomplete subscription payload and your test has to hide a null-field error to pass, fix the emitter (or the subscription return type) in the same commit — do not narrow the selection to dodge the bug.
- **No `sleep()` / fixed delays.** The single exception is the ~200ms subscription warm-up above. For async state transitions (audit consumer, webhook → invoice status), poll with a bounded `waitFor(...)` pattern.
- **No mocks.** Everything hits the real running stack. If your spec needs to stub something, you're writing an integration test — move it to `apps/api-gateway/**/*.integration.spec.ts`.
- **No direct DB writes.** Integration tests own DB-level setup. E2E composes state via GraphQL mutations + seed fixtures. Reading this instance's `roviq_test` with `psql` is fine for diagnosis, not for setup.
- **A journey that needs a clean institute** creates one (`helpers/fresh-institute.ts`: platform admin creates and activates it, the first admin signs in with the emailed password and changes it). Do not bend a seeded institute.
- **No hardcoded credentials or UUIDs.** Use `E2E_USERS` and `SEED` / `SEED_IDS`.
- **No string interpolation for credentials in GraphQL queries.** Always use the `variables` object (query-injection risk and makes the query cacheable).
- **No `describe.skip` without a reason + issue link.** The skip title must name the blocker (e.g. `ROV-232 — TCIssuanceWorkflow worker not registered`).
- **No `subscriptions-transport-ws`.** Use `graphql-ws` v6 via `subscribeOnce`.
- **No testing internal implementation details.** Assert on the externally observable outcome (GraphQL response, subscription event, email in Mailpit), never on which NATS subject was published or which SQL ran.
