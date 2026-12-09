import { Injectable } from '@nestjs/common';
import type { I18nContent } from '@roviq/database';
import type { BillingInterval, FeatureLimits } from '@roviq/ee-billing-types';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { getRequestContext } from '@roviq/request-context';
import { billingError } from '../billing.errors.ts';
import { type PlanListParams, PlanRepository } from '../repositories/plan.repository.ts';

@Injectable()
export class PlanService {
  constructor(
    private readonly repo: PlanRepository,
    private readonly eventBus: EventBusService,
  ) {}

  async listPlans(resellerId: string, params: PlanListParams) {
    return this.repo.findByResellerId(resellerId, params);
  }

  async getPlan(resellerId: string, id: string) {
    const plan = await this.repo.findById(resellerId, id);
    if (!plan) billingError('PLAN_NOT_FOUND', 'Subscription plan not found');
    return plan;
  }

  async createPlan(
    resellerId: string,
    input: {
      name: I18nContent;
      description?: I18nContent;
      code: string;
      interval: BillingInterval;
      amount: bigint;
      currency?: string;
      trialDays?: number;
      entitlements: FeatureLimits;
      sortOrder?: number;
    },
  ) {
    // Validate amount is non-negative (0 = free plan, >0 = paid plan)
    if (input.amount < 0n) {
      billingError('PLAN_NOT_FOUND', 'Plan amount must be non-negative');
    }

    // Validate unique code per reseller (among non-deleted)
    const existing = await this.repo.findByCode(resellerId, input.code);
    if (existing) {
      billingError('PLAN_CODE_DUPLICATE', `Plan code "${input.code}" already exists`);
    }

    const { userId } = getRequestContext();

    const plan = await this.repo.create(resellerId, {
      resellerId,
      name: input.name,
      description: input.description,
      code: input.code,
      interval: input.interval,
      amount: input.amount,
      currency: input.currency ?? 'INR',
      trialDays: input.trialDays ?? 0,
      entitlements: input.entitlements,
      sortOrder: input.sortOrder ?? 0,
      createdBy: userId,
      updatedBy: userId,
    });

    this.eventBus.emit(EVENT_PATTERNS.BILLING.plan.created, { id: plan.id, name: plan.name });
    return plan;
  }

  async updatePlan(
    resellerId: string,
    id: string,
    input: {
      version: number;
      name?: I18nContent;
      description?: I18nContent;
      amount?: bigint;
      interval?: BillingInterval;
      /** Number of free trial days before billing starts (0 = no trial) */
      trialDays?: number;
      /** Display order in plan listing — lower numbers appear first */
      sortOrder?: number;
      entitlements?: FeatureLimits;
    },
  ) {
    const { version, ...data } = input;
    const result = await this.repo.update(resellerId, id, data, version);
    if (result.kind === 'not_found') planNotFound();
    if (result.kind === 'stale') {
      billingError(
        'CONCURRENT_MODIFICATION',
        'Plan was modified by another request. Refresh and try again.',
      );
    }
    this.eventBus.emit(EVENT_PATTERNS.BILLING.plan.updated, { id });
    for (const tenantId of result.entitlementsChangedFor) {
      this.eventBus.emit(EVENT_PATTERNS.BILLING.plan.entitlements_changed, {
        planId: id,
        tenantId,
      });
    }
    return result.plan;
  }

  async archivePlan(resellerId: string, id: string) {
    const result = await this.repo.archive(resellerId, id);
    if (result.kind === 'not_found') planNotFound();
    if (result.kind === 'already_there') {
      billingError('PLAN_ALREADY_ARCHIVED', 'The plan is already archived');
    }
    this.eventBus.emit(EVENT_PATTERNS.BILLING.plan.archived, { id });
    return result.plan;
  }

  async restorePlan(resellerId: string, id: string) {
    const result = await this.repo.restore(resellerId, id);
    if (result.kind === 'not_found') planNotFound();
    if (result.kind === 'already_there') {
      billingError('PLAN_NOT_ARCHIVED', 'Only an archived plan can be restored');
    }
    this.eventBus.emit(EVENT_PATTERNS.BILLING.plan.restored, { id });
    return result.plan;
  }

  async deletePlan(resellerId: string, id: string) {
    const result = await this.repo.softDelete(resellerId, id);
    if (result === 'not_found') planNotFound();
    if (result === 'has_history') {
      billingError(
        'PLAN_HAS_HISTORY',
        'A plan that a subscription has used can be archived, not deleted',
      );
    }
    this.eventBus.emit(EVENT_PATTERNS.BILLING.plan.deleted, { id });
  }
}

function planNotFound(): never {
  billingError('PLAN_NOT_FOUND', 'Subscription plan not found');
}
