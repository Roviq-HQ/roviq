# Notification delivery alerts

The notification service measures its own delivery and sends a test message (the canary) every
15 minutes (`docs/architecture.md` → "Notifications"). Sixteen OpenObserve alerts in
`docker/openobserve/alerts/notification_*.json` watch it; the metrics they read are listed in
`docs/infrastructure.md` → "Observability". Each section below is what to check first when one
fires. `page` alerts mean messages are not reaching people now; `ticket` alerts can wait for
working hours.

The admin portal's Monitoring page shows the sends and failures per channel for the last 24
hours, the canary's last success per channel and the WhatsApp senders' status.

## Service down

`notification_service_down` (page): no notification service reported a running Temporal worker
for 2 minutes, or one reported that its worker stopped.

1. `GET /health` on each notification service: `notificationWorker.state` says `stopped` or the
   call does not answer.
2. The service's log: `Notification worker failed to start` or `stopped with an error` names the
   cause; it retries every 30 seconds by itself.
3. Temporal answers at `TEMPORAL_ADDRESS`, and at least one instance has
   `NOTIFICATION_WORKER_ENABLED=true`.
4. No sample at all with the service up: its telemetry is off (`OTEL_EXPORTER_OTLP_ENDPOINT`).

## Canary missing

`notification_canary_missing` (page): the provider accepted no canary on one channel in the last
two runs the timetable scheduled (label `channel`). The canary runs only in its windows (by
default every 15 minutes from 06:30 to 09:45, then hourly to 15:00, India time, Monday to
Saturday), so the alert can fire only then, at the earliest 5 minutes after the second missed run.
`notification_canary_expected_since` is the start of that run; `notification_canary_last_success`
is older than it while the alert fires.

1. `notification_deliveries` rows of type `DELIVERY_CANARY` for that channel, newest first:
   `FAILED` gives the `error_code`, `SKIPPED` the `skip_reason`.
2. No row at all: the schedule did not run (Temporal UI, schedule `notification-delivery-canary`;
   its calendar entries should match `NOTIFICATION_CANARY_*` in `docs/deployment.md`)
   or the event waited (see "Events stuck" below).
3. `FAILED` with a provider code: check the provider's status page and the credentials of that
   channel (`docs/deployment.md` → "Notification delivery").
4. `SKIPPED` with `no_provider`, `no_template` or `sender_cap`: a setting or a sender changed.
5. `SKIPPED` with `rate_limited`: the sender was held for longer than a canary may wait (7
   seconds), or by the provider's throttle. A canary waits out the per-person gap of 6 seconds
   and starts each WhatsApp category 7 seconds after the one before, so the gap alone never
   skips one. Look for other messages to the canary number and for `WA_RATE_LIMITED` failures.

## Failure rate

`notification_failure_rate` (page): over 20% of the attempts on a channel failed in 10 minutes,
with at least 20 attempts.

1. The `reason` label of `notification_delivery{status="FAILED"}` in OpenObserve: one code for
   most failures points at the provider or the credentials, many codes at the recipients' data.
2. A provider code meaning unreachable or rate limited: the provider's status page; a second
   provider in `NOTIFICATION_<CHANNEL>_PROVIDER` takes over only for those codes.
3. Auth codes (`EAUTH`, `FCM_AUTH`, …): rotated or expired credentials.

## Sender blocked

`notification_sender_blocked` (page): a WhatsApp sender's status is `BLOCKED` (label `channel`):
the provider refused a send with `WA_SENDER_BLOCKED`, restricted its account (see "Account
restricted"), or a platform admin blocked it. It lasts until the sender is active again.

1. WhatsApp: the service has already marked the sender `BLOCKED` and opened its breaker, so an
   institute's messages go through the platform's sender. Resolve the restriction in the
   provider's console, then activate the sender again in the admin portal's messaging senders;
   activating clears its breaker and its throttle.
2. A blocked platform sender leaves WhatsApp without a sender: messages are skipped
   `no_provider` until it is active again.
3. SMS has no sender row: `SMS_SENDER_BLOCKED` opens the SMS provider's breaker and raises
   "Breaker opened" below. The sender header or the account was suspended at the provider; check
   the registration.

## Breaker opened

`notification_breaker_opened` (page): a circuit breaker is open (labels `channel`, `provider`): a
provider or a WhatsApp sender answered "cannot send now" 5 times in a row within a minute, or
blocked the sender. The code that opened it is the `reason` label of the counter
`notification_breaker_opened`. The alert clears when a send through it succeeds, or 10 minutes
after it opened if nothing is sent through it.

1. Sends through it are held as `DEFERRED` with `provider_paused` and tried again after a
   minute, when one probe goes through: a success closes the breaker, a failure keeps it open
   for another minute. With a second provider in `NOTIFICATION_<CHANNEL>_PROVIDER`, that one
   takes the messages meanwhile; an institute's own WhatsApp sender falls back to the platform's.
2. `reason` `*_UNREACHABLE`, `FCM_SERVER_ERROR` or an SMTP connection code: the provider's status
   page and the network from the service to it.
3. `reason` `EAUTH`, `FCM_AUTH` or `*_SENDER_BLOCKED`: credentials or the account; see "Sender
   blocked" above for WhatsApp.
4. Nothing is lost while it is open: a message gives up only after about 8 hours of holds, and
   is then recorded `SKIPPED` with `provider_paused`.

## Events stuck

`notification_events_stuck` (page): an event on the `NOTIFICATION` stream waited over 5 minutes
for its consumer (label `consumer`).

1. The notification service is running and connected to NATS (its log, `GET /health`).
2. The service's log for `Handler failed for "NOTIFICATION.…"`: a handler that keeps failing
   holds its consumer until the message is dead-lettered.
3. `jetstream_consumer_num_pending` and `jetstream_consumer_num_ack_pending` of that consumer
   show whether it is idle or overloaded.

## Dead letters

`notification_dead_letters` (ticket): a `NOTIFICATION.*` event was dead-lettered in the last 5
minutes, so its notification was never sent.

1. The admin portal's Dead Letter Queue tab: the subject and the error of the message.
2. Fix the cause, then replay it from there; the handlers are safe to run twice.
3. More on the queue: [DLQ message spike](dlq-messages.md).

## Unconfirmed deliveries

`notification_unconfirmed_deliveries` (page): the provider accepted WhatsApp messages and reported
them neither delivered nor failed (labels `channel`, `category`). A message counts 2 minutes
after it was sent when it is an authentication template (a sign-in code), 15 minutes otherwise,
and leaves the count when a report arrives or it is 24 hours old. The platform users who manage
senders also get one e-mail and in-app message per sender, category and day.

1. The admin portal's Monitoring page, "WhatsApp senders": the number shows how many messages are
   unconfirmed, the last delivery check of each template category and the last failure code.
2. One category only (for example `AUTHENTICATION`) while another is delivered: the provider
   holds that kind of message for this account or these recipients. Check, in the provider's
   console, the number's quality and messaging limit, the payment method, and the template of
   that category.
3. Every category: the provider's delivery reports may not be reaching the service. Check the
   webhook subscription (`docs/deployment.md` → "WhatsApp alerts" → "Webhook") and
   `notification_webhook_ignored`.
4. `notification_canary_last_delivered` (labels `channel`, `category`) is the time the provider
   last reported a canary delivered; `notification_canary_last_success` only says it was accepted.

## Skips rising

`notification_skips_rising` (ticket): deliveries were skipped with `no_provider` or `no_template`
in the last 15 minutes (labels `channel`, `reason`).

1. `no_provider`: `NOTIFICATION_<CHANNEL>_PROVIDER` is unset on that service, or WhatsApp has no
   active sender.
2. `no_template`: a template is missing from `SMS_TEMPLATE_IDS` or not approved by the provider
   (`docs/deployment.md` → "SMS" and "WhatsApp alerts").
3. Expected while a channel is being set up; the alert stops once the skips stop.

## Template rejected

`notification_template_rejected` (ticket): a WhatsApp template is `REJECTED`, `PAUSED` or
`DISABLED` at the provider on some account, or has waited 48 hours for its review
(`PENDING_LONG`); the label `reason` says which. Sends of the alerts that use it are skipped as
`no_template` on that account, before the provider is called. Only names the code still defines
are counted, on accounts that have a sender.

1. The admin Monitoring page's "WhatsApp senders": each sender lists its templates with their
   status and the provider's rejection reason.
2. A rejection names the rule the body broke: fix the wording under a new name (`…_v2`), never
   by editing the provider's copy. "Sync now" submits it; the sync retires the old name's row,
   which clears the alert.
3. A paused template recovers by itself when its quality improves; the provider's console shows
   the quality.
4. `PENDING_LONG`: press "Sync now" (it reads the provider's list again). Still waiting: the
   review is stuck at the provider; ask its support.

## Template changed

`notification_template_changed` (ticket): the provider approved a template under another
category than the one declared (`CATEGORY_CHANGED`), or its text was edited at the provider
(`OUT_OF_STEP`). A recategorised template is not sent, so nothing goes out at the other price.

1. "WhatsApp senders" on the Monitoring page shows which template and on which account.
2. `CATEGORY_CHANGED`: the body does not say what it is about for the reader (their ward, their
   account, their request), or it reads as a promotion. Reword it under a new name and sync. What
   the templates the provider accepted as utility have in common:
   - It is about one record of the reader's, named by structured values: a name, a class, a
     date, an amount, a time. No variable carries text a person typed (a summary, remarks): the
     provider judges the message with its variables, and free text can say anything.
   - It opens with what it is ("Attendance update", "Fee reminder", "Security alert", "Request
     update") and ends with a fixed factual line ("Please contact the institute if this is not
     correct."), never an instruction to act in the product ("Please approve or reject it", "The
     request page has the full details") or an invitation to open it.
   - A status may be a variable (`marked {{3}}`), and the button names the page it opens ("View
     request", not "Open Campilot").

   The provider's Template Library has no request or approval entry, and the sync submits the
   code's own text, so library templates are not an option.
3. `OUT_OF_STEP`: someone edited it in the provider's console. Bring the code's definition and
   the provider's copy back together under a new name.

## Platform account restricted

`notification_platform_account_restricted` (page): the provider restricted, disabled or deleted
the account of the platform's own sender (event of the last 15 minutes, `PLATFORM_RESTRICTED`).
Every sender of the account is `BLOCKED`. **Every institute without a sender of its own gets no
WhatsApp messages**; their alerts still go by push, email and in the app.

1. The Monitoring page's "WhatsApp senders": the platform's row shows the event and its time; the
   rows of `messaging_account_events` hold the whole history (`kind`, `detail`).
2. The provider's console says what is restricted and how to appeal. Follow it there.
3. When the provider ends it ("Account notice", `LIFTED`), activate the sender with
   `adminActivateMessagingSender` in the admin API. Nothing activates it by itself.
4. An institute that cannot wait can be given a sender of its own, on another account.

## Account restricted

`notification_account_restricted` (page): the same for an institute's account (`RESTRICTED`), or
an announced restriction (`RESTRICTION_ANNOUNCED`: nothing is blocked yet).

1. The institute's messages go through the platform's sender meanwhile: check that it is active
   and has room under its cap.
2. Resolve the restriction in the provider's console with the institute, then activate the sender.
3. `RESTRICTION_ANNOUNCED`: act before its date; the console names it.
4. A restriction that does not say what it restricts is taken as one of sending, and blocks. When
   the console shows that only something else is restricted (calls, adding numbers), activate the
   senders at once.

## Sender flagged

`notification_sender_flagged` (page): the provider flagged a number because people block or report
its messages. It keeps sending until the provider lowers its limit or blocks it.

1. The Monitoring page names the number. `adminWhatsAppUsage` shows which institute and category
   send most through it.
2. Pause the sender (`adminPauseMessagingSender`) when one kind of message is the cause, and stop
   that message first.
3. The flag ends by itself when the quality recovers; the row then shows no quality.

## Account security

`notification_account_security` (page): a number's two-step PIN was changed or removed in the
provider's console, somebody asked for it, or the business was reported compromised (`SECURITY`).

1. Ask who did it. Nobody changes a PIN through the product.
2. Not known: sign everybody out of the provider's console, change its passwords, set the PIN
   again, and replace the sender's token (`adminRotateMessagingSenderToken`).

## Account notice

`notification_account_notice` (ticket), label `reason`:

1. `LIMIT_LOWERED`: the sender already sends up to the lower of its cap and the provider's limit;
   the Monitoring page shows both. Lower `dailyCap`, or raise the quality so the limit returns.
2. `QUALITY_LOW`: as "Sender flagged", with time to act.
3. `LIFTED`: a restriction ended or an account was approved. Activate the senders that should send.
4. `WARNING`: a policy violation, a refused limit increase, a restriction of something other than
   sending, or an event this version does not know. The row's `kind` is the provider's word for it.

## Checking that an alert fires

The e2e stack has no metrics store, so an alert is checked on the dev stack after a change to its
rule or to the metric it reads. Each single-event alert reads a gauge (`docs/infrastructure.md` →
"Observability"), so the first event after a restart counts.

1. `pnpm tilt trigger observability` loads the rules and restarts both services.
2. Cause one event of the kind the rule watches, for example a send to a channel whose provider
   is unset (`no_provider`), or a breaker opened by stopping the provider (5 failed sends within a
   minute).
3. Within a minute the rule's query in OpenObserve (Metrics, PromQL) answers above 0, and the
   alert fires on its next run. When the condition ends, the query reads 0 on the next export.
