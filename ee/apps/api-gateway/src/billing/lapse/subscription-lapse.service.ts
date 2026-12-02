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
import { SUBSCRIPTION_LAPSE_GRACE_DAYS } from '../workflows/billing.constants';
import {
  type LapseSubscription,
  SubscriptionLapseRepository,
} from './repositories/subscription-lapse.repository';

const DAY_MS = 86_400_000;
/** Subscriptions whose grace is handled in one sweep; the rest wait for the next day. */
const SWEEP_LIMIT = 500;
/** A subscription in one of these keeps its institute working. */
const LIVE_STATUSES: readonly SubscriptionStatus[] = ['TRIALING', 'ACTIVE', 'PAUSED', 'PAST_DUE'];
/** A subscription in one of these lifts a suspension billing set. */
const COVERING_STATUSES: readonly SubscriptionStatus[] = ['TRIALING', 'ACTIVE'];

/**
 * When billing suspends an institute and when it lifts that suspension.
 *
 * - A subscription ends when it is cancelled now, when the period of a cancel asked for at period
 *   end is over, or when its trial expires.
 * - The institute keeps working for SUBSCRIPTION_LAPSE_GRACE_DAYS after that; then, if it has no
 *   live subscription and is ACTIVE, billing suspends it. Each ended subscription is acted on
 *   once, so a person who lifts that suspension is not overruled the next day.
 * - Paying an invoice restores only that invoice's subscription, and only from PAST_DUE.
 * - A billing suspension is lifted when the institute has an active or trialing subscription
 *   again. A suspension a person set (or took over from billing) is never lifted here.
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
      if (subscriptionId) await this.restorePaidSubscription(subscriptionId);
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
      const ended = await this.repo.findGraceEnded(graceEndedBy, SWEEP_LIMIT);
      let suspended = 0;
      for (const sub of ended) {
        const covered = await this.repo.hasSubscriptionIn(sub.tenantId, LIVE_STATUSES);
        if (!covered && (await this.institutes.suspendForBilling(sub.tenantId)) === 'suspended') {
          suspended++;
          this.logger.log(`Institute ${sub.tenantId} suspended: subscription ${sub.id} lapsed`);
        }
        // After the suspension: a failure in between leaves the subscription for the next run.
        await this.repo.markGraceHandled(sub.id, now);
      }
      return { handled: ended.length, suspended };
    });
  }

  private async restorePaidSubscription(subscriptionId: string): Promise<void> {
    const sub = await this.repo.findSubscription(subscriptionId);
    if (sub?.status !== 'PAST_DUE') return;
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
