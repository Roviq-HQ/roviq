import { Injectable } from '@nestjs/common';
import { SUBSCRIPTION_STATE_MACHINE, type SubscriptionStatus } from '@roviq/common-types';
import { i18nDisplay } from '@roviq/database';
import { BillingPeriod } from '@roviq/domain';
import type { BillingInterval } from '@roviq/ee-billing-types';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS, type EventPattern } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import { billingError, testInstituteNotBilled } from '../billing.errors.ts';
import { PlanRepository } from '../repositories/plan.repository.ts';
import { mayChangePlan } from '../repositories/plan-usage.ts';
import {
  type PlanRefusal,
  SubscriptionRepository,
} from '../repositories/subscription.repository.ts';
import { InvoiceService } from './invoice.service.ts';

// Subscription transitions are validated via SUBSCRIPTION_STATE_MACHINE
// (`@roviq/common-types/state-machines/subscription.ts`) — single source of
// truth shared with the frontend dropdown.

type SubscriptionEvent = Record<string, unknown> & {
  subscriptionId: string;
  tenantId: string;
  resellerId: string;
};

@Injectable()
export class SubscriptionService {
  constructor(
    private readonly subscriptionRepo: SubscriptionRepository,
    private readonly planRepo: PlanRepository,
    private readonly invoiceService: InvoiceService,
    private readonly eventBus: EventBusService,
  ) {}

  // GraphQL clients subscribe to the aggregate `BILLING.subscription.status_changed`
  // subject for any subscription lifecycle change. Every specific subject (created /
  // paused / activated / cancelled / expired / plan_changed) fans out to it so
  // subscribers don't need to listen to N specific subjects.
  private emitEvent(pattern: EventPattern, data: SubscriptionEvent) {
    this.eventBus.emit(pattern, data);
    if (
      (pattern as string).startsWith('BILLING.subscription.') &&
      pattern !== EVENT_PATTERNS.BILLING.subscription.status_changed
    ) {
      this.eventBus.emit(EVENT_PATTERNS.BILLING.subscription.status_changed, data);
    }
  }

  // ---------------------------------------------------------------------------
  // Assign plan to institute
  // ---------------------------------------------------------------------------

  async assignPlan(resellerId: string, input: { tenantId: string; planId: string }) {
    // Row security on subscriptions checks the reseller only, so the institute is read first.
    if (!(await this.subscriptionRepo.ownsInstitute(resellerId, input.tenantId))) {
      billingError('INSTITUTE_NOT_FOUND', 'Institute not found');
    }

    // Check no active subscription exists
    const existing = await this.subscriptionRepo.findActiveByTenant(resellerId, input.tenantId);
    if (existing) {
      billingError('SUBSCRIPTION_ALREADY_ACTIVE', 'Institute already has an active subscription');
    }

    // Fetch and validate plan
    const plan = await this.planRepo.findById(resellerId, input.planId);
    if (!plan) billingError('PLAN_NOT_FOUND', 'Subscription plan not found');
    if (plan.status !== 'ACTIVE') planNotActive();
    if (plan.resellerId !== resellerId) {
      billingError('PLAN_NOT_FOUND', 'Plan does not belong to this reseller');
    }
    if (
      plan.amount > 0n &&
      (await this.subscriptionRepo.isTestInstitute(resellerId, input.tenantId))
    ) {
      testInstituteNotBilled();
    }

    const { userId } = getRequestContext();
    const now = new Date();
    // One trial per institute per plan: a later subscription to the plan is billed at once.
    const hasTrial =
      plan.trialDays > 0 &&
      !(await this.subscriptionRepo.hadTrialOnPlan(resellerId, input.tenantId, input.planId));
    const period = BillingPeriod.fromInterval(now, plan.interval as BillingInterval);

    const created = await this.subscriptionRepo.create(resellerId, {
      tenantId: input.tenantId,
      resellerId,
      planId: input.planId,
      status: hasTrial ? 'TRIALING' : 'ACTIVE',
      currentPeriodStart: period.start,
      currentPeriodEnd: period.end,
      trialEndsAt: hasTrial ? new Date(now.getTime() + plan.trialDays * 86_400_000) : null,
      createdBy: userId,
      updatedBy: userId,
    });
    if (created.kind !== 'ok') refusePlan(created.kind);
    const { subscription } = created;

    // Generate first invoice for non-trial plans (before emitting event)
    if (!hasTrial && plan.amount > 0n) {
      const planName = i18nDisplay(plan.name as Record<string, string>) || 'Plan';
      await this.invoiceService.generateInvoice(resellerId, 'RVQ', {
        tenantId: input.tenantId,
        subscriptionId: subscription.id,
        planName,
        planAmountPaise: plan.amount,
        periodStart: period.start,
        periodEnd: period.end,
      });
    }

    // Emit after invoice is generated to avoid inconsistent state
    this.emitEvent(EVENT_PATTERNS.BILLING.subscription.created, {
      subscriptionId: subscription.id,
      tenantId: input.tenantId,
      resellerId,
      planId: input.planId,
      status: subscription.status,
    });

    return subscription;
  }

  // ---------------------------------------------------------------------------
  // Change plan (proration)
  // ---------------------------------------------------------------------------

  async changePlan(resellerId: string, subscriptionId: string, newPlanId: string) {
    const sub = await this.subscriptionRepo.findById(resellerId, subscriptionId);
    if (!sub) billingError('SUBSCRIPTION_NOT_FOUND', 'Subscription not found');

    if (!mayChangePlan(sub.status)) planChangeRefused();

    const newPlan = await this.planRepo.findById(resellerId, newPlanId);
    if (!newPlan) billingError('PLAN_NOT_FOUND', 'New plan not found');
    if (newPlan.status !== 'ACTIVE') planNotActive();
    if (
      newPlan.amount > 0n &&
      (await this.subscriptionRepo.isTestInstitute(resellerId, sub.tenantId))
    ) {
      testInstituteNotBilled();
    }

    // Calculate proration
    const now = Date.now();
    const periodStart = sub.currentPeriodStart?.getTime() ?? now;
    const periodEnd = sub.currentPeriodEnd?.getTime() ?? now;
    const totalPeriod = periodEnd - periodStart;
    const remainingPeriod = Math.max(0, periodEnd - now);
    const remainingFraction = totalPeriod > 0 ? remainingPeriod / totalPeriod : 0;

    const oldAmount = Number(sub.plan.amount);
    const newAmount = Number(newPlan.amount);
    const credit = Math.round(remainingFraction * oldAmount);
    const charge = Math.round(remainingFraction * newAmount);
    const prorationDelta = charge - credit;

    const changed = await this.subscriptionRepo.changePlan(resellerId, subscriptionId, {
      fromPlanId: sub.planId,
      toPlanId: newPlanId,
      lastPlanChange: {
        oldPlanId: sub.planId,
        newPlanId,
        prorationDelta,
        credit,
        charge,
        changedAt: new Date().toISOString(),
      },
    });
    if (changed.kind === 'subscription_terminal') planChangeRefused();
    if (changed.kind === 'subscription_changed') {
      billingError(
        'CONCURRENT_MODIFICATION',
        'The subscription changed in the meantime. Refresh and try again.',
      );
    }
    if (changed.kind !== 'ok') refusePlan(changed.kind);

    this.emitEvent(EVENT_PATTERNS.BILLING.subscription.plan_changed, {
      subscriptionId,
      tenantId: sub.tenantId,
      resellerId,
      oldPlanId: sub.planId,
      newPlanId,
      prorationDelta,
    });

    return changed.subscription;
  }

  // ---------------------------------------------------------------------------
  // Pause
  // ---------------------------------------------------------------------------

  async pauseSubscription(resellerId: string, subscriptionId: string, reason?: string) {
    const sub = await this.subscriptionRepo.findById(resellerId, subscriptionId);
    if (!sub) billingError('SUBSCRIPTION_NOT_FOUND', 'Subscription not found');

    SUBSCRIPTION_STATE_MACHINE.assertTransition(sub.status as SubscriptionStatus, 'PAUSED');

    const updated = await this.subscriptionRepo.update(resellerId, subscriptionId, {
      status: 'PAUSED',
      pausedAt: new Date(),
      pauseReason: reason ?? null,
    });

    this.emitEvent(EVENT_PATTERNS.BILLING.subscription.paused, {
      subscriptionId,
      tenantId: sub.tenantId,
      resellerId,
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // Resume
  // ---------------------------------------------------------------------------

  async resumeSubscription(resellerId: string, subscriptionId: string) {
    const sub = await this.subscriptionRepo.findById(resellerId, subscriptionId);
    if (!sub) billingError('SUBSCRIPTION_NOT_FOUND', 'Subscription not found');

    SUBSCRIPTION_STATE_MACHINE.assertTransition(sub.status as SubscriptionStatus, 'ACTIVE');

    const updated = await this.subscriptionRepo.update(resellerId, subscriptionId, {
      status: 'ACTIVE',
      pausedAt: null,
      pauseReason: null,
    });

    this.emitEvent(EVENT_PATTERNS.BILLING.subscription.activated, {
      subscriptionId,
      tenantId: sub.tenantId,
      resellerId,
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // Cancel
  // ---------------------------------------------------------------------------

  async cancelSubscription(resellerId: string, subscriptionId: string, reason?: string) {
    const sub = await this.subscriptionRepo.findById(resellerId, subscriptionId);
    if (!sub) billingError('SUBSCRIPTION_NOT_FOUND', 'Subscription not found');

    SUBSCRIPTION_STATE_MACHINE.assertTransition(sub.status as SubscriptionStatus, 'CANCELLED');

    const updated = await this.subscriptionRepo.update(resellerId, subscriptionId, {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelReason: reason ?? null,
    });

    this.emitEvent(EVENT_PATTERNS.BILLING.subscription.cancelled, {
      subscriptionId,
      tenantId: sub.tenantId,
      resellerId,
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // Expire (trial ended without payment)
  // ---------------------------------------------------------------------------

  async expireSubscription(resellerId: string, subscriptionId: string) {
    const sub = await this.subscriptionRepo.findById(resellerId, subscriptionId);
    if (!sub) billingError('SUBSCRIPTION_NOT_FOUND', 'Subscription not found');

    SUBSCRIPTION_STATE_MACHINE.assertTransition(sub.status as SubscriptionStatus, 'EXPIRED');

    const updated = await this.subscriptionRepo.update(resellerId, subscriptionId, {
      status: 'EXPIRED',
    });

    this.emitEvent(EVENT_PATTERNS.BILLING.subscription.expired, {
      subscriptionId,
      tenantId: sub.tenantId,
      resellerId,
    });
    return updated;
  }

  // ---------------------------------------------------------------------------
  // List / Read
  // ---------------------------------------------------------------------------

  async listSubscriptions(
    resellerId: string,
    params: { status?: string; first: number; after?: string },
  ) {
    return this.subscriptionRepo.findByResellerId(resellerId, params);
  }

  async getSubscription(resellerId: string, subscriptionId: string) {
    return this.subscriptionRepo.findById(resellerId, subscriptionId);
  }

  /** Institute-scoped: returns null when no active subscription (not an error) */
  async getActiveByTenant(resellerId: string, tenantId: string) {
    return this.subscriptionRepo.findActiveByTenant(resellerId, tenantId);
  }
}

function planChangeRefused(): never {
  billingError('SUBSCRIPTION_TERMINAL', 'Only active or trialing subscriptions can change plan');
}

function planNotActive(): never {
  billingError('PLAN_NOT_ACTIVE', 'Plan is not active');
}

function refusePlan(kind: PlanRefusal): never {
  if (kind === 'plan_not_active') planNotActive();
  billingError('PLAN_NOT_FOUND', 'Subscription plan not found');
}
