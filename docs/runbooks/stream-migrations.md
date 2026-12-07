# JetStream Stream Migrations

JetStream forbids in-place changes to a stream's `retention` or `storage`
policy. Changing `subjects` is in-place mutable; everything else needs a
delete + recreate, which **drops un-acked messages**. This runbook
documents the safe migration sequence.

## Layered defense

1. **Source of truth** — `libs/backend/nats-jetstream/src/streams/stream.config.ts`
   declares every stream. PRs that touch this file own the migration.
2. **Pre-deploy gate** — `pnpm check:jetstream-drift` (run in the e2e-api
   CI job) compares source against the e2e NATS stack. A PR that changes
   `STREAMS.X.retention` without a coordinated deploy plan fails CI.
3. **Boot-time gate** — `assertDriftRecreateAllowed`
   ([drift-gate.ts](../../libs/backend/nats-jetstream/src/streams/drift-gate.ts))
   refuses to silently recreate a drifted stream at api-gateway boot.
   Set `NATS_STREAM_DRIFT_RECREATE=true` only inside a maintenance window.

## When the CI gate fires

Output looks like:

```
check:jetstream-drift — 1 drift(s) detected at nats://localhost:4222:

  STUDENT.retention
    source:   limits
    deployed: workqueue
```

You have two paths:

### Option A — Revert the source change

If the change was unintentional, revert the `STREAMS.X` edit. The gate
passes again on the next CI run; nothing to deploy.

### Option B — Coordinated migration

If the change is intentional (e.g. moving from `workqueue` to `interest`
because a second consumer needs fanout):

1. **Drain the stream** in production:
   - Stop emitters for the affected prefix (feature-flag the producer
     code path off, OR scale producer replicas to zero).
   - Wait until consumers ack everything currently in the stream
     (`nats consumer info <stream> <consumer>` → `num_pending: 0`).
2. **Schedule maintenance window** — communicate downtime, since the
   stream will briefly not exist between delete and recreate.
3. **Deploy api-gateway with the gate enabled**:

   ```
   NATS_STREAM_DRIFT_RECREATE=true
   ```

   Boot logs will show:

   ```
   Stream "STUDENT" drift detected (retention workqueue → limits) —
     destroying and recreating per NATS_STREAM_DRIFT_RECREATE=true
   ```
4. **Re-enable producers**.
5. **Unset `NATS_STREAM_DRIFT_RECREATE`** on the next deploy. Leaving it
   on is dangerous — a future accidental drift would silently destroy
   un-acked messages.
6. **Confirm** post-deploy: `pnpm check:jetstream-drift` against staging
   shows no drift.

## When `pnpm check:jetstream-drift` reports an `orphan`

A stream exists on the cluster but isn't in source `STREAMS`. Two
possibilities:

- Leftover from a deleted feature → delete the stream:
  `nats stream rm <name>` (after confirming no producer/consumer code
  references it).
- Source was edited and the entry removed — re-add to `STREAMS` if the
  feature is still live, or commit to the deletion via the path above.

## Renaming one subject inside a stream

Every stream in `STREAMS` takes its whole prefix (`STUDENT.>`), so a new subject under the same
prefix needs no stream change. What changes is the consumers.

A consumer's `filter_subject` is the `@EventPattern` pattern. Its durable name comes from:

- a gateway handler: `gatewayConsumer(pattern)` (`gateway-<subject in kebab case>`), so a new
  subject gets a new durable;
- any other handler: the `durable` in its `@EventPattern` extras (the notification service names
  them, for example `notification-fee`), or the pattern in kebab case when none is given.

At boot `JetStreamServer.ensureConsumers` creates a missing durable and updates `max_deliver` and
`ack_wait` in place. It cannot change the filter in place: a durable kept with a new filter is
deleted and created again only with `NATS_STREAM_DRIFT_RECREATE=true`, and without it the service
refuses to boot. Give the new handler a new durable name. No code deletes a durable that no
handler uses any more, and `check:jetstream-drift` does not report one.

Steps, for `STUDENT.old` to `STUDENT.new`:

1. **Release 1.** Add `STUDENT.new` to `EVENT_PATTERNS` and its schema to `event-schemas.ts`.
   Add a handler on `STUDENT.new` beside each `STUDENT.old` handler, with a new durable. Switch
   every `eventBus.emit` to `STUDENT.new`, and every `pubSub.asyncIterableIterator` topic with
   it; the payload key in the subscription's `resolve` and `filter` is the camelCase subject
   (`toSubscriptionKey`), so it changes too. Keep the `STUDENT.old` handlers: they deliver what
   was published before the release and by instances that still run the old code. Do not publish
   both subjects: each would reach its own handler and the work would run twice.
   - Proof: the `nats-jetstream` unit tests (`event-schemas.spec.ts` and `stream.config.spec.ts`:
     every subject has a schema and a stream, and a subject written as a string in an emit, an
     `@EventPattern` or a subscription topic is registered) and `pnpm check:event-handlers` (the new handler's class is in a
     module's `controllers`).
2. **Wait until nothing is left for the old subject.** For each old durable:

   ```bash
   nats consumer info STUDENT gateway-student-old --json | jq '{num_pending, num_ack_pending}'
   nats stream subjects STUDENT 'STUDENT.old'
   ```

   Both counts of the first command must be `0`. What the second shows depends on the stream's
   retention in `stream.config.ts`:

   | Retention   | Streams            | When the old subject is empty                                                                                           |
   | ----------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
   | `workqueue` | every other stream | An acknowledged message is removed, so `nats stream subjects` lists no message for `STUDENT.old`                        |
   | `interest`  | `NOTIFICATION`     | A message is removed once every consumer whose filter matches it has acknowledged it, so the same command lists nothing |
   | `limits`    | `AUDIT`, `DLQ`     | Acknowledged messages stay until the stream's limits remove them: rely on the consumer counts, not on the stream        |

3. **Release 2.** Remove the `STUDENT.old` handlers, the subject from `EVENT_PATTERNS` and its
   schema. The same unit tests prove that nothing still names it.
4. **Delete each old durable** once release 2 runs on every instance (an instance with the old
   code creates it again at boot):

   ```bash
   nats consumer rm STUDENT gateway-student-old
   ```

## Renaming a stream's prefix

`ensureStreams` (`libs/backend/nats-jetstream/src/streams/stream.manager.ts`) runs when each app
boots: it creates every stream in `STREAMS` that is missing and updates the subjects of the rest.
It never deletes a stream that left `STREAMS`.

Steps, for prefix `OLD` to `NEW`:

1. **Release 1.** Add a `NEW` stream to `STREAMS` beside `OLD` (`NEW.>`, the same `retention`,
   `storage` and `maxDeliver`), the `NEW.*` subjects with their schemas, and a handler on each
   `NEW.*` subject beside the `OLD.*` one. `gatewayConsumer` finds the stream from the prefix; a
   notification-service handler names `stream: 'NEW'` in its extras. Switch every emit and
   subscription topic to `NEW.*`, as for one subject above.
   - Proof: the same `nats-jetstream` unit tests and `pnpm check:event-handlers`.
     `pnpm check:jetstream-drift` against the target reports `NEW.missing` before the deploy and
     nothing after it.
2. **Wait until `OLD` is empty**: every `OLD` durable shows `num_pending` and `num_ack_pending`
   at `0` (`nats consumer info OLD <durable>`), and for a `workqueue` or `interest` stream
   `nats stream info OLD` shows no messages.
3. **Release 2.** Remove `OLD` from `STREAMS` and the `OLD.*` subjects, schemas and handlers.
   `pnpm check:jetstream-drift` now reports `OLD.orphan`.
4. **Delete the old stream** once release 2 runs on every instance (an instance with the old code
   creates it again at boot). Deleting a stream deletes its consumers. Then
   `pnpm check:jetstream-drift` reports no drift.

   ```bash
   nats stream rm OLD
   ```

`NATS_STREAM_DRIFT_RECREATE` stays unset for both renames: no existing stream changes its
retention or storage, and no existing durable changes its filter. It is needed only for a
retention or storage change (Option B above) or a durable kept with a new filter.

## Local testing

Reproduce the gate locally:

```bash
pnpm e2e:up                                    # brings up NATS at :4222
# edit STREAMS.STUDENT.retention to a different value
pnpm check:jetstream-drift                     # → exits 1 with a clear diff
# revert
pnpm check:jetstream-drift                     # → exits 0
```

## Related

- Source of truth: `libs/backend/nats-jetstream/src/streams/stream.config.ts`
- Boot gate: `libs/backend/nats-jetstream/src/streams/drift-gate.ts`
- CI gate: `scripts/check-jetstream-drift.ts`
- Linear: ROV-255 (this runbook), ROV-245 (stream registry origin)
