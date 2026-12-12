# Billing Module

Enterprise-only billing system for managing subscription plans, subscriptions, invoices, and payment gateway integrations.

## Architecture

```
ee/apps/api-gateway/src/billing/     # NestJS billing feature module
ee/libs/backend/payments/            # @roviq/ee-payments — provider-agnostic payment gateway lib
```

### Feature module (`ee/apps/api-gateway/src/billing/`)

| File                                          | Purpose                                                                                                                                |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `billing.module.ts`                           | Wires the repositories, services, resolvers and webhook controllers; imports PaymentsModule                                            |
| `reseller/*.service.ts`                       | Business logic per area: plans, subscriptions, invoices, payments, gateway configs, dashboard                                          |
| `repositories/`                               | Drizzle queries through `withReseller()` / `withTenant()`; every read and write runs under RLS                                         |
| `reseller/`, `institute/`, `admin/` resolvers | Code-first GraphQL resolvers per scope — thin, delegate to the services                                                                |
| `billing-subscriptions.resolver.ts`           | GraphQL subscriptions (realtime), see "Realtime" below                                                                                 |
| `webhook/`                                    | REST `POST /webhooks/razorpay/:resellerId` and `POST /webhooks/cashfree/:resellerId` — verify signatures, delegate to `PaymentService` |
| `dto/`                                        | GraphQL input types with `class-validator` decorators                                                                                  |
| `models/`                                     | GraphQL object types (code-first)                                                                                                      |

### Payment gateway library (`ee/libs/backend/payments/`)

Provider-agnostic abstraction over Razorpay and Cashfree.

| File                                 | Purpose                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------- |
| `ports/payment-gateway.port.ts`      | `PaymentGateway` interface — the contract all adapters implement                            |
| `adapters/razorpay.adapter.ts`       | Razorpay implementation                                                                     |
| `adapters/cashfree.adapter.ts`       | Cashfree implementation                                                                     |
| `factory/payment-gateway.factory.ts` | `PaymentGatewayFactory` — resolves the correct adapter by provider name or institute config |
| `payments.module.ts`                 | NestJS module exporting `PaymentGatewayFactory`                                             |

## Data Model

### Tables (all in `subscription_plans`, `subscriptions`, `invoices`, `payment_gateway_configs`, `payment_events`)

- **SubscriptionPlan** — plan definitions (name, amount, currency, interval, feature limits, isActive)
- **Subscription** — links an institute to a plan; tracks status, provider IDs, billing periods
- **Invoice** — payment records tied to subscriptions; tracks amount, status, billing period
- **PaymentGatewayConfig** — one per institute, stores which provider (Razorpay/Cashfree) they use
- **PaymentEvent** — idempotent webhook event log; `providerEventId` unique constraint prevents duplicate processing

### RLS

All billing tables (except `subscription_plans`) have Row-Level Security:

- `tenant_isolation_*` policies scope reads/writes by `institute_id` using `app.current_tenant_id`
- `admin_platform_access_*` policies grant platform admins full access via `app.is_platform_admin`
- `subscription_plans` has no RLS — plans are platform-level, visible to all

## Subscription Lifecycle

```
[Plan Created] ──▶ assignPlanToInstitute
                         │
                    ┌─────┴──────┐
                    │ Free plan  │ Paid plan
                    │ (amount=0) │ (amount>0)
                    ▼            ▼
               ACTIVE      PENDING_PAYMENT ──webhook──▶ ACTIVE
                    │            │
                    ▼            ▼
               CANCELED    ┌──────────────┐
                           │  PAST_DUE    │◀── halted/past_due webhook
                           │  PAUSED      │◀── pause action or webhook
                           │  CANCELED    │◀── cancel action or webhook
                           │  COMPLETED   │◀── completed webhook
                           └──────────────┘
```

### Free plans (amount=0)

- No payment gateway interaction
- Subscription goes directly to ACTIVE
- No checkout URL returned
- Cancel sets CANCELED immediately (no proration)

### Paid plans

- Gateway creates a provider plan + provider subscription
- Returns a checkout URL for the institute to complete payment
- Provider webhooks drive status transitions (activated → ACTIVE, halted → PAST_DUE, etc.)
- Cancel at cycle end: records `canceledAt`; the provider webhook or the daily lapse run sets CANCELED when the period ends ("Suspension by billing")
- Cancel immediately: calls gateway cancel, sets CANCELED; provider handles proration/refunds

## Paying an invoice online

The institute's invoice page (`/billing/invoices/:id`) pays the balance through the reseller's default gateway.

1. **Pay online** calls `initiatePayment(invoiceId)`. Only `SENT`, `PARTIALLY_PAID` and `OVERDUE` invoices are payable (`PAID` answers `INVOICE_ALREADY_PAID`, others `INVOICE_NOT_PAYABLE`); another institute's invoice answers `INVOICE_NOT_FOUND`. The institute needs a phone number and email (`PAYER_CONTACT_MISSING`).
2. If the invoice already has a `PENDING` gateway payment, the order is looked up on **the gateway it was made on** (the row's `gatewayProvider`, not the reseller's current default):
   - open for the same amount: reopened, so repeated clicks leave one pending payment;
   - expired, re-priced, unknown to the current credentials (test → live keys), or its provider no longer configured: the row is marked `FAILED` and a new order is created;
   - paid: the captured payment is read from the gateway (`findPaidPayment`) and recorded on the spot; `INVOICE_ALREADY_PAID` only if the gateway has not exposed the payment yet.
3. The result carries `gatewayProvider` and `checkoutPayload`:
   - **Razorpay**: the page loads `checkout.razorpay.com/v1/checkout.js` and opens the modal. Its handler calls `verifyPayment({ gatewayOrderId, gatewayPaymentId, signature })`; the server checks the HMAC of `order_id|payment_id`. No `callback_url`, because it would bypass the handler.
   - **Cashfree**: the page loads the v3 JS SDK and redirects with `paymentSessionId`. Cashfree returns the payer to `<institute portal>/billing/invoices/:id?order_id=<order>` (origin of `BILLING_RETURN_URL`); the page calls `verifyPayment({ gatewayOrderId })`, retrying up to four times 3 s apart while the answer is `PAYMENT_VERIFICATION_FAILED`. The server reads the paid order from Cashfree; nothing from the browser is trusted.
4. Every order carries its invoice and institute (`notes` on Razorpay, `order_tags` on Cashfree); webhooks read them back as `owner`.
5. Settling is one transaction (`PaymentRepository.settleGatewayOrder`): the order's row, `PENDING` or `FAILED` and not yet captured, becomes `SUCCEEDED` and its amount is added to the invoice. Browser verify, the webhook and a reopened paid order can race; only the first settles, so the invoice is credited once. A `FAILED` row is settled too, because a payer can still pay an order that a newer one replaced.
6. Webhooks act only on captures (`payment.captured` on Razorpay, `PAYMENT_SUCCESS_WEBHOOK` with `SUCCESS` on Cashfree). A capture whose order has no row is recorded from `owner` with `recordGatewayPayment` (insert `ON CONFLICT DO NOTHING` on the unique `gateway_payment_id`, invoice update in the same transaction); without a matching invoice it is logged and acknowledged.

Errors reach the page as codes (`ErrorCode`) and are shown with copy from `instituteBilling.errors`, never the server message.

## Webhook Processing

1. `POST /webhooks/{razorpay|cashfree}` receives raw request
2. Controller verifies signature via `gateway.verifyWebhook()`
3. `billingService.processWebhookEvent()` atomically claims event (unique `providerEventId`)
4. Processes subscription status change + creates invoice on charge/capture
5. Marks event as processed only after handler succeeds (failed handlers leave events retryable)
6. Emits NATS event for downstream consumers

## Event Bus

All state changes emit NATS events via `ClientProxy`:

- `billing.plan.created`, `billing.plan.updated`
- `billing.subscription.created`, `.canceled`, `.paused`, `.resumed`
- `billing.webhook.{provider}`

## Rules enforced by the backend

- **One default gateway per reseller.** Online orders go to the default config. Saving a config as default clears the previous one in the same transaction, and the partial unique index `gwc_reseller_default_key` enforces it. `UPI_DIRECT` cannot be the default: a bare UPI address cannot take an online order.
- **A plan in use is archived, never deleted.** `deletePlan` answers `PLAN_HAS_HISTORY` when any subscription, of any status, is or was on the plan; a subscription keeps the plans it left in `metadata.previousPlanIds`. `archivePlan` and `restorePlan` answer `PLAN_ALREADY_ARCHIVED` and `PLAN_NOT_ARCHIVED` when there is nothing to change, and leave subscriptions alone. Assigning or changing to an archived plan answers `PLAN_NOT_ACTIVE`, decided under a lock on the plan, so a plan being archived or deleted at the same moment is not taken. Only an `ACTIVE` or `TRIALING` subscription changes its plan (`SUBSCRIPTION_TERMINAL`), decided under a lock on the subscription. `subscriptionPlans` lists active plans unless `status` names others; `includeDeleted` adds deleted ones and `deletedOnly` lists nothing else, both for a caller who may delete plans. `subscriberCount` counts every subscription that is or was on the plan, `activeSubscriberCount` those on it that have not ended; the counts are the reseller's own, and null to anyone else.
- **One trial per institute per plan.** `assignPlanToInstitute` starts the subscription `TRIALING`, with `trial_ends_at` set, only when the plan has trial days and no earlier subscription of the institute that is or was on the plan (`metadata.previousPlanIds` counts) had a trial (`trial_ends_at` set), whatever its status. Otherwise it starts `ACTIVE` with `trial_ends_at` null and is billed like a plan without trial days: the first invoice is issued at once for a paid plan. A trial on another plan does not count (`SubscriptionRepository.hadTrialOnPlan`).
- **Cash collector.** `recordManualPayment` stores who took a cash payment as `collected_by_id`: the team member named in `collectedById`, or the person recording it. The named member must be an active member of the caller's reseller; a member of another reseller, a deactivated one and an unknown id all answer `COLLECTOR_NOT_FOUND`, and `collectedById` with another method answers `BAD_REQUEST`. `collected_by_id` and `verified_by_id` reference `reseller_memberships`.
- **Refunds are per payment.** `issueRefund` takes a payment id; `invoicePayments(invoiceId)` lists an invoice's payments for the reseller. A partly refunded payment can be refunded again up to what is left.
- **One live invoice per subscription and billing period.** The unique index `invoices_subscription_period_key` on `(subscription_id, period_start)` covers every invoice that is not `CANCELLED` or `REFUNDED`, so a cancelled or refunded invoice frees its period. `generateInvoice` answers `INVOICE_PERIOD_ALREADY_BILLED` for a period that has one, before it takes a number from the reseller's sequence; assigning a paid plan bills the first period itself. Invoice numbers are counted per reseller (`uq_invoice_number_reseller`), so two resellers can hold the same number.
- **A test institute is never billed.** For an institute marked `is_demo` (the sandbox and the demo institute: `docs/deployment.md` → "Sandbox institute"), `assignPlan` and `changePlan` refuse a paid plan and `generateInvoice` refuses, all with `TEST_INSTITUTE_NOT_BILLED` before anything is written or a number is taken; a free plan is allowed. The renewal run moves its period without an invoice.

## Paid features

A plan sells feature keys in `entitlements.features`. `createSubscriptionPlan` and `updateSubscriptionPlan` accept only catalogue keys, each once (`HasCatalogueFeatures`), and answer `VALIDATION_FAILED` otherwise. When an update changes a plan's entitlements, `PlanService` emits `BILLING.plan.entitlements_changed` (`planId`, `tenantId`) once for each institute with a subscription on the plan that has not ended. `EntitlementCacheConsumer` then drops that institute's cached entitlements, so the change applies on its next request. How the keys gate the product: [Feature gate](../../docs/features/feature-gate.md).

## Realtime

GraphQL subscriptions in `billing-subscriptions.resolver.ts`. Each event carries ids only; the client refetches what it shows (`useRefetchAfterEvent`: a query whose request is in flight when the event arrives is refetched once that request settles).

| Scope     | Subscription                   | Fires on                                                             | Payload                              |
| --------- | ------------------------------ | -------------------------------------------------------------------- | ------------------------------------ |
| institute | `mySubscriptionStatusChanged`  | any change to the institute's subscription                           | `subscriptionId`, `tenantId`         |
| institute | `myInvoiceGenerated`           | an invoice raised for the institute                                  | `invoiceId`, `tenantId`              |
| institute | `myPaymentStatusChanged`       | any change to one of its payments                                    | `paymentId`, `invoiceId`, `tenantId` |
| reseller  | `resellerInvoiceGenerated`     | an invoice raised for one of its institutes                          | `invoiceId`, `tenantId`              |
| reseller  | `resellerPaymentReceived`      | money captured or recorded                                           | `paymentId`, `invoiceId`, `tenantId` |
| reseller  | `resellerPaymentStatusChanged` | every payment change, including a UPI proof waiting for verification | `paymentId`, `invoiceId`, `tenantId` |
| reseller  | `resellerSubscriptionChanged`  | any change to a subscription of one of its institutes                | `subscriptionId`, `tenantId`         |

Delivery is filtered on the `tenantId` / `resellerId` inside the event, so the event schemas in `event-schemas.ts` require both ids on `BILLING.subscription.status_changed`, `BILLING.payment.status_changed`, `BILLING.payment.succeeded` and `BILLING.invoice.generated`. An event without them is delivered to nobody.

## Reseller deletion

Deleting a reseller (`adminDeleteReseller`) moves its institutes to the built-in reseller and emits `RESELLER.status_changed` with `newStatus: DELETED`. `ResellerDeletionConsumer` starts `resellerDeletionCleanupWorkflow` on the `billing-automation` task queue with the workflow id `reseller-deletion-cleanup-<resellerId>-<deletedAt in ms>`. Temporal refuses a second start of that id, so a redelivered event starts nothing, while a later deletion of the same reseller id gets its own cleanup. The activity `cleanupResellerDeletion`, in one transaction as `roviq_admin`:

- moves every subscription of the reseller to the built-in reseller and clears its `gateway_subscription_id` and `gateway_provider`, so nothing acts on it at the deleted reseller's gateway. A moved subscription keeps its plan and price and renews on it; a platform admin can move it to a plan of the built-in reseller by hand;
- sets the reseller's `ACTIVE` plans and gateway configs to `INACTIVE`, which blocks new subscriptions on them;
- leaves invoices and payments on the original reseller.

Renewal invoices of a moved subscription are issued by the built-in reseller. An institute's access token names the institute's reseller when it is issued (sign-in and every refresh), the built-in reseller once moved, so **Pay online** on such an invoice uses the built-in reseller's default gateway and answers `PAYMENT_GATEWAY_NOT_CONFIGURED` when the built-in reseller has no active one; the deleted reseller's gateway is never called.

Rows are written with `updated_by = SYSTEM_USER_ID`. A second run changes nothing and reports zero counts. The cleanup runs only where `BILLING_WORKER_ENABLED=true`; without it the workflow waits in Temporal.

## Daily runs

The billing worker creates or updates five Temporal schedules when it starts (`BILLING_SCHEDULES` in `ee/apps/api-gateway/src/billing/workflows/billing.constants.ts`; overlap `SKIP`, catch-up window 24 hours). Each starts one workflow on the task queue `billing-automation`; the activities run as `roviq_admin` and write `updated_by = SYSTEM_USER_ID`. A run that repeats changes nothing.

| Schedule                          | UTC   | What the run does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `billing-renewal-cron`            | 00:00 | For each `ACTIVE` subscription with no cancel asked for whose period ends within `RENEWAL_LEAD_DAYS` (7): issues the invoice of the next period (status `SENT`, due in `INVOICE_DUE_DAYS` (15), 18% GST, a number from the reseller's sequence) and emits `BILLING.invoice.generated`. A plan of amount 0, and a test institute, get no invoice. Once the period has ended, the subscription moves to the next period. One invoice per subscription and period (a unique index). The same run then cancels every subscription that has been `PAST_DUE` for `PAST_DUE_GRACE_DAYS` (7) (`BILLING.subscription.cancelled`) |
| `billing-trial-expiry-cron`       | 01:00 | A `TRIALING` subscription past `trial_ends_at` becomes `EXPIRED` (`BILLING.subscription.expired`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `billing-overdue-cron`            | 02:00 | A `SENT` or `PARTIALLY_PAID` invoice past `due_at` becomes `OVERDUE`, and its subscription, when `ACTIVE`, becomes `PAST_DUE` (`BILLING.subscription.status_changed`).                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `billing-upi-expiry-cron`         | 03:00 | A UPI payment whose proof nobody verified in time is reversed: the invoice is owed again, and its own subscription goes back to `PAST_DUE` only when the invoice is unpaid and past due                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `billing-subscription-lapse-cron` | 03:30 | "Suspension by billing" below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

`subscriptions.past_due_since` holds when the subscription became `PAST_DUE`: a trigger sets it on that change and clears it on any other status, and a check keeps the two in step, so the 7 days count from the status change whoever made it. A payment of the overdue invoice returns the subscription to `ACTIVE` ("Suspension by billing" → "A payment").

The reseller role updates only these columns of `subscriptions`: `status`, `plan_id`, `cancelled_at`, `cancel_reason`, `paused_at`, `pause_reason`, `metadata`, `updated_at`, `updated_by`. The period, trial, end and grace columns are written by the runs above and by the platform role, and no runtime role but the platform's deletes a subscription.

### Notices

The notification service sends each billing notice to the institute's active members with the institute admin role, in-app and on the channels the institute has configured: a subscription created, paused, cancelled or ended, a payment received or failed (from the gateway's webhook), and the suspension warning. A notice links to the institute portal's billing page. An issued or overdue invoice sends no notice: it shows on the billing page.

## Suspension by billing

Billing suspends an institute only after its last subscription has ended and a grace has passed, and lifts only a suspension it set itself (`SubscriptionLapseService`, `ee/apps/api-gateway/src/billing/lapse/`).

- **When a subscription ends.** `subscriptions.ended_at` is set with the status `CANCELLED` or `EXPIRED` and only then (a check in the database; a trigger fills it with the time of the write when the writer leaves it out). A cancel made now ends now. A cancel asked for at period end (`cancelled_at` set on a live subscription) ends at the period end, or the trial end when there is no period, or when it was asked for when there is neither. Renewal invoices skip such a subscription. An expired trial ends at `trial_ends_at`.
- **The grace.** The institute keeps working for `SUBSCRIPTION_LAPSE_GRACE_DAYS` (30) after `ended_at`. The product has no read-only mode for the grace.
- **The daily run.** `subscriptionLapseWorkflow` runs on the schedule `billing-subscription-lapse-cron` (03:30 UTC), which the billing worker creates or updates when it starts. It ends the subscriptions whose period-end cancel is due, then takes each ended subscription whose grace is over and that billing has not handled (`grace_handled_at` is null). When the institute has no subscription in `TRIALING`, `ACTIVE`, `PAUSED` or `PAST_DUE`, no other subscription ended within the grace (the grace runs from the last end), and the institute is `ACTIVE`, it is suspended with the source `BILLING` and `INSTITUTE.suspended` (scope `billing`). The subscription is then marked handled, and also when the institute was covered, within a later grace, or already suspended by billing; a person who lifts billing's suspension is not overruled the next day. While a person holds the institute (`INACTIVE`, or suspended by the platform or the reseller) the subscription stays unhandled: once they reactivate it without a plan, the next run suspends it as billing. To let an institute keep working, assign it a plan. Last, the run lifts every billing suspension whose institute is covered again, in case the event below was missed.
- **The warning.** `SUSPENSION_WARNING_DAYS` (7) before the grace ends, the same run emits `BILLING.subscription.suspension_scheduled` once for the ended subscription (`grace_warned_at`), with the date of the suspension, unless the institute is covered or a later end has started a new grace. The institute's admins get the notice.
- **A payment.** When an invoice becomes fully paid (`BILLING.invoice.paid`), only the subscription of that invoice (of the same institute) goes from `PAST_DUE` to `ACTIVE`; a `CANCELLED` or `EXPIRED` subscription is never restored.
- **Lifting.** After a payment or any subscription event (`BILLING.subscription.status_changed`), an institute that billing suspended and that has a `TRIALING` or `ACTIVE` subscription again goes back to `ACTIVE` (`INSTITUTE.activated`, scope `billing`).
- **A person's suspension wins.** `institutes.suspension_source` says who suspended: `PLATFORM`, `RESELLER` or `BILLING` (a check allows it on a `SUSPENDED` institute only; a suspended row without a source counts as a person's). Billing never lifts a `PLATFORM` or `RESELLER` suspension and never suspends an institute that is not `ACTIVE`. When the platform or the reseller suspends an institute billing had suspended, the suspension becomes theirs (no new event), and a later payment leaves it in place. The platform may lift a billing suspension; the reseller may lift only a suspension it set (`resellerReactivateInstitute` answers `INVALID_STATE_TRANSITION` otherwise).

The schedules run only where `BILLING_WORKER_ENABLED=true`.

## Environment Variables

| Variable                  | Required            | Description                                                                                                                                                                                                   |
| ------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RAZORPAY_KEY_ID`         | For Razorpay        | API key ID                                                                                                                                                                                                    |
| `RAZORPAY_KEY_SECRET`     | For Razorpay        | API key secret                                                                                                                                                                                                |
| `RAZORPAY_WEBHOOK_SECRET` | For Razorpay        | Webhook signature verification                                                                                                                                                                                |
| `CASHFREE_CLIENT_ID`      | For Cashfree        | Client ID                                                                                                                                                                                                     |
| `CASHFREE_CLIENT_SECRET`  | For Cashfree        | Client secret                                                                                                                                                                                                 |
| `CASHFREE_ENVIRONMENT`    | For Cashfree        | `SANDBOX` or `PRODUCTION`                                                                                                                                                                                     |
| `CASHFREE_API_VERSION`    | For Cashfree        | API version (e.g., `2025-01-01`)                                                                                                                                                                              |
| `BILLING_RETURN_URL`      | Yes (EE)            | Institute portal URL that subscription checkout returns to (e.g., `http://localhost:4200/billing/subscriptions`). Its origin is also used for the Cashfree invoice return, `/billing/invoices/:id?order_id=…` |
| `ROVIQ_EE`                | Yes                 | Set to `true` to load BillingModule                                                                                                                                                                           |
| `BILLING_WORKER_ENABLED`  | On one gateway (EE) | `true` runs the billing worker (task queue `billing-automation`), which runs the reseller deletion cleanup and keeps the five daily schedules ("Daily runs")                                                  |

## Testing

```bash
# Unit tests (no external services needed)
nx run api-gateway:test -- billing
nx run ee-payments:test

# E2E — Vitest against a running stack (Tilt or Docker `--profile e2e`)
pnpm test:e2e:api

# Teardown (Docker profile only)
pnpm e2e:down
```

**Unit tests** mock the repository, NATS client, and payment gateway factory. No DB or external services required.

**E2E tests** live in `e2e/api-gateway-e2e/src/billing.api-e2e.spec.ts` and run the full billing flow against a live gateway: login → create plan → assign to institute → subscription lifecycle (cancel, pause, resume). Paid subscriptions use simulated webhook payloads signed with sandbox gateway credentials.
