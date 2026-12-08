import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  INSTITUTE_BILLING_ACCESS,
  type InstituteBillingAccess,
  SUBSCRIPTION_STATE_MACHINE,
  type SubscriptionStatus,
} from '@roviq/common-types';
import { SYSTEM_USER_ID } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS, type EventPattern } from '@roviq/nats-jetstream';
import { requestContext } from '@roviq/request-context';
import {
  SUBSCRIPTION_LAPSE_GRACE_DAYS,
  SUSPENSION_WARNING_DAYS,
} from '../workflows/billing.constants.ts';
import {
  type GraceCursor,
  type LapseSubscription,
  SubscriptionLapseRepository,
} from './repositories/subscription-lapse.repository.ts';

const DAY_MS = 86_400_000;
/** Ended subscriptions read per page of the sweep. */
const SWEEP_PAGE = 500;
/** A subscription in one of these keeps its institute working. */
const LIVE_STATUSES: readonly SubscriptionStatus[] = ['TRIALING', 'ACTIVE', 'PAUSED', 'PAST_DUE'];
/** A subscription in one of these lifts a suspension billing set. */
const COVERING_STATUSES: readonly SubscriptionStatus[] = ['TRIALING', 'ACTIVE'];

/**
 * When billing suspends an institute and when it lifts that suspension.
 *
 * - A subscription ends when it is cancelled now, when the period of a cancel asked for at period
 *   end is over, or when its trial expires.
 * - The institute keeps working for SUBSCRIPTION_LAPSE_GRACE_DAYS after its last subscription
 *   ended; then, if it has no live subscription and is ACTIVE, billing suspends it.
 * - An ended subscription is marked handled once billing suspended the institute, or found it
 *   covered or within a later grace. While a person holds the institute (INACTIVE, or suspended by
 *   the platform or the reseller) it stays unhandled: once they reactivate it without a plan, the
 *   next run suspends it as billing. A person who lifts billing's own suspension is not overruled.
 * - Paying an invoice restores only that invoice's subscription, and only from PAST_DUE.
 * - SUSPENSION_WARNING_DAYS before the grace ends the institute is told once that it will be
 *   suspended (`BILLING.subscription.suspension_scheduled`).
 * - A billing suspension is lifted when the institute has an active or trialing subscription
 *   again: on the payment or subscription event, and by the daily run as a repair.
 */
@Injectable()
export class SubscriptionLapseService {
  private readonly logger = new Logger(SubscriptionLapseService.name);

  constructor(
    private readonly repo: SubscriptionLapseRepository,
    @Inject(INSTITUTE_BILLING_ACCESS) private readonly institutes: InstituteBillingAccess,
    private readonly eventBus: EventBusService,
  ) {}

  async onInvoicePaid(subscriptionId: string | null, tenantId: string): Promise<void> {
    await asBilling(async () => {
      if (subscriptionId) await this.restorePaidSubscription(subscriptionId, tenantId);
      await this.liftIfCovered(tenantId);
    });
  }

  async onSubscriptionChanged(tenantId: string): Promise<void> {
    await asBilling(() => this.liftIfCovered(tenantId));
  }

  /** Ends the cancellations asked for at period end whose period is over. */
  async endScheduledCancellations(now = new Date()): Promise<number> {
    return asBilling(async () => {
      const ended = await this.repo.endScheduledCancellations(now);
      for (const sub of ended) this.emit(EVENT_PATTERNS.BILLING.subscription.cancelled, sub);
      return ended.length;
    });
  }

  /** Suspends the institutes whose last subscription ended more than the grace ago. */
  async suspendLapsedInstitutes(now = new Date()): Promise<{ handled: number; suspended: number }> {
    return asBilling(async () => {
      const graceEndedBy = new Date(now.getTime() - SUBSCRIPTION_LAPSE_GRACE_DAYS * DAY_MS);
      let handled = 0;
      let suspended = 0;
      let after: GraceCursor | null = null;
      for (;;) {
        const page = await this.repo.findGraceEnded(graceEndedBy, SWEEP_PAGE, after);
        for (const sub of page) {
          const outcome = await this.applyGraceEnd(sub, graceEndedBy);
          if (outcome === 'suspended') suspended++;
          // Held by a person (INACTIVE, their suspension): looked at again on the next run, so
          // billing suspends once that person reactivates the institute without a plan.
          if (outcome !== 'held') {
            await this.repo.markGraceHandled(sub.id, now);
            handled++;
          }
        }
        const last = page.at(-1);
        if (page.length < SWEEP_PAGE || !last?.endedAt) break;
        after = { endedAt: last.endedAt, id: last.id };
      }
      return { handled, suspended };
    });
  }

  /**
   * Tells the institutes whose grace ends within SUSPENSION_WARNING_DAYS that billing is about
   * to suspend them; each ended subscription is announced once, and only while nothing covers
   * the institute and no later end has started a new grace.
   */
  async warnBeforeSuspension(now = new Date()): Promise<number> {
    return asBilling(async () => {
      const graceMs = SUBSCRIPTION_LAPSE_GRACE_DAYS * DAY_MS;
      const endedAfter = new Date(now.getTime() - graceMs);
      const endedBy = new Date(endedAfter.getTime() + SUSPENSION_WARNING_DAYS * DAY_MS);
      let warned = 0;
      for (;;) {
        const page = await this.repo.findGraceEnding(endedAfter, endedBy, SWEEP_PAGE);
        for (const sub of page) {
          const covered =
            (await this.repo.hasSubscriptionIn(sub.tenantId, LIVE_STATUSES)) ||
            (sub.endedAt !== null && (await this.repo.hasEndAfter(sub.tenantId, sub.endedAt)));
          if (!covered && sub.endedAt) {
            this.eventBus.emit(EVENT_PATTERNS.BILLING.subscription.suspension_scheduled, {
              subscriptionId: sub.id,
              tenantId: sub.tenantId,
              resellerId: sub.resellerId,
              suspendsAt: new Date(sub.endedAt.getTime() + graceMs).toISOString(),
            });
            warned++;
          }
          // Marked either way, so the next page starts after it.
          await this.repo.markGraceWarned(sub.id, now);
        }
        if (page.length < SWEEP_PAGE) break;
      }
      return warned;
    });
  }

  /**
   * Lifts every billing suspension whose institute is covered again. The in-process events
   * that normally lift one are delivered at most once; this daily pass repairs a missed one.
   */
  async liftCoveredSuspensions(): Promise<number> {
    return asBilling(async () => {
      let lifted = 0;
      for (const tenantId of await this.repo.findBillingSuspendedCovered(COVERING_STATUSES)) {
        if ((await this.institutes.liftBillingSuspension(tenantId)) === 'lifted') lifted++;
      }
      return lifted;
    });
  }

  private async applyGraceEnd(
    sub: LapseSubscription,
    graceEndedBy: Date,
  ): Promise<'suspended' | 'held' | 'done'> {
    if (await this.repo.hasSubscriptionIn(sub.tenantId, LIVE_STATUSES)) return 'done';
    // The grace runs from the institute's last end: a later one still in its grace decides.
    if (await this.repo.hasEndAfter(sub.tenantId, graceEndedBy)) return 'done';
    const outcome = await this.institutes.suspendForBilling(sub.tenantId);
    if (outcome === 'held') return 'held';
    if (outcome !== 'suspended') return 'done';
    this.logger.log(`Institute ${sub.tenantId} suspended: subscription ${sub.id} lapsed`);
    // A plan assigned between the coverage check and the suspension lifts it at once.
    await this.liftIfCovered(sub.tenantId);
    return 'suspended';
  }

  private async restorePaidSubscription(subscriptionId: string, tenantId: string): Promise<void> {
    const sub = await this.repo.findSubscription(subscriptionId);
    if (sub?.status !== 'PAST_DUE') return;
    if (sub.tenantId !== tenantId) {
      this.logger.warn(`Invoice paid for ${tenantId} names subscription ${sub.id} of another`);
      return;
    }
    SUBSCRIPTION_STATE_MACHINE.assertTransition(sub.status, 'ACTIVE');
    const restored = await this.repo.changeStatus(sub.id, 'PAST_DUE', 'ACTIVE');
    if (restored) this.emit(EVENT_PATTERNS.BILLING.subscription.activated, restored);
  }

  private async liftIfCovered(tenantId: string): Promise<void> {
    if (!(await this.repo.hasSubscriptionIn(tenantId, COVERING_STATUSES))) return;
    if ((await this.institutes.liftBillingSuspension(tenantId)) === 'lifted') {
      this.logger.log(`Institute ${tenantId}: billing suspension lifted`);
    }
  }

  private emit(pattern: EventPattern, sub: LapseSubscription): void {
    const data = { subscriptionId: sub.id, tenantId: sub.tenantId, resellerId: sub.resellerId };
    this.eventBus.emit(pattern, data);
    this.eventBus.emit(EVENT_PATTERNS.BILLING.subscription.status_changed, data);
  }
}

/** Billing acts with no caller: its writes are recorded as the system user's. */
function asBilling<T>(fn: () => Promise<T>): Promise<T> {
  return requestContext.run(
    {
      tenantId: null,
      resellerId: null,
      userId: SYSTEM_USER_ID,
      scope: null,
      impersonatorId: null,
      correlationId: randomUUID(),
    },
    fn,
  );
}
