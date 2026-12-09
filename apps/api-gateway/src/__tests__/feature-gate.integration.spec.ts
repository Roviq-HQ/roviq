/**
 * The feature gate against the real database with EE on: an institute reaches a paid operation
 * only while its plan includes the key, a plan edit takes effect at once despite the cache, and
 * `myFeatures` answers for the caller's institute alone.
 */

import { randomUUID } from 'node:crypto';
import { ErrorCode } from '@roviq/common-types';
import { entitlementCacheKey } from '@roviq/entitlements';
import { EventBusService } from '@roviq/event-bus';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  cleanupTestInstitute,
  cleanupTestReseller,
  createInMemoryRedis,
  createInstituteToken,
  createIntegrationApp,
  createResellerToken,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
} from '@roviq/testing/integration';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../app/app.module.ts';
import {
  type FeaturePlan,
  removeFeaturePlan,
  subscribeToPlanWith,
} from './feature-plan.fixture.ts';

const KEY = 'examination.report_cards';
const LIMITS = { maxStudents: null, maxStaff: null, maxStorageMb: null, auditLogRetentionDays: 90 };

const MY_FEATURES = '{ myFeatures }';
const REPORT_CARDS = 'query ($y: ID!) { reportCards(academicYearId: $y) { id } }';
const DELETE_REPORT_CARD = 'mutation ($id: ID!) { deleteReportCard(id: $id) }';
const SUBJECT_TOPICS = 'query ($s: ID!) { subjectTopics(subjectId: $s) { id } }';
const UPDATE_PLAN = `mutation ($id: ID!, $input: UpdatePlanInput!) {
  updateSubscriptionPlan(id: $id, input: $input) { id version }
}`;
const CREATE_PLAN = `mutation ($input: CreatePlanInput!) {
  createSubscriptionPlan(input: $input) { id }
}`;
const PLAN_VERSION = 'query ($id: ID!) { subscriptionPlan(id: $id) { version } }';

describe('Feature gate', () => {
  let result: IntegrationAppResult;
  const redis = createInMemoryRedis();
  let reseller: TestReseller;
  let resellerToken: string;
  /** On a plan without the key, until a test adds it. */
  let locked: TestInstitute;
  let lockedPlan: FeaturePlan;
  /** On a plan with the key. */
  let unlocked: TestInstitute;
  let unlockedPlan: FeaturePlan;
  /** No subscription at all. */
  let unsubscribed: TestInstitute;

  const tokenOf = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });
  const ask = <T>(inst: TestInstitute, query: string, variables: Record<string, unknown> = {}) =>
    gqlRequest<T>(result.httpServer, { query, variables, token: tokenOf(inst) });
  const asReseller = <T>(query: string, variables: Record<string, unknown>) =>
    gqlRequest<T>(result.httpServer, { query, variables, token: resellerToken });

  const expectFeatureRefused = (res: { errors?: { extensions?: Record<string, unknown> }[] }) => {
    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FEATURE_NOT_AVAILABLE);
    expect(res.errors?.[0]?.extensions?.feature).toBe(KEY);
  };

  const setPlanFeatures = async (planId: string, features: string[]) => {
    const current = await asReseller<{ subscriptionPlan: { version: number } }>(PLAN_VERSION, {
      id: planId,
    });
    const version = current.data?.subscriptionPlan.version;
    expect(version).toBeTypeOf('number');
    return asReseller<{ updateSubscriptionPlan: { id: string } }>(UPDATE_PLAN, {
      id: planId,
      input: { version, entitlements: { ...LIMITS, features } },
    });
  };

  beforeAll(async () => {
    process.env.ROVIQ_EE = 'true';
    process.env.BILLING_ENCRYPTION_KEY =
      process.env.BILLING_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [
        // A store that keeps values, so the cache is really read and really dropped.
        { provide: REDIS_CLIENT, useValue: redis },
        {
          provide: 'JETSTREAM_CLIENT',
          useValue: {
            emit: () => ({ subscribe: () => ({ unsubscribe: () => undefined }) }),
            send: () => ({ subscribe: () => ({ unsubscribe: () => undefined }) }),
            connect: async () => undefined,
            close: async () => undefined,
          },
        },
      ],
    });

    reseller = await createTestReseller(result.db);
    resellerToken = createResellerToken({
      sub: reseller.userId,
      resellerId: reseller.resellerId,
      membershipId: reseller.membershipId,
      roleId: reseller.roleId,
    });
    locked = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    unlocked = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    unsubscribed = await createTestInstitute(result.db, { resellerId: reseller.resellerId });
    lockedPlan = await subscribeToPlanWith(result.db, locked.tenantId, []);
    unlockedPlan = await subscribeToPlanWith(result.db, unlocked.tenantId, [KEY]);
  });

  afterAll(async () => {
    for (const plan of [lockedPlan, unlockedPlan]) {
      if (plan) await removeFeaturePlan(result.db, plan);
    }
    for (const inst of [locked, unlocked, unsubscribed]) {
      if (inst) await cleanupTestInstitute(result.db, inst);
    }
    if (reseller) await cleanupTestReseller(result.db, reseller);
    await result?.close();
  });

  it("should answer myFeatures with the caller's institute's keys only", async () => {
    const lockedRes = await ask<{ myFeatures: string[] }>(locked, MY_FEATURES);
    const unlockedRes = await ask<{ myFeatures: string[] }>(unlocked, MY_FEATURES);

    expect(lockedRes.data?.myFeatures).toEqual([]);
    expect(unlockedRes.data?.myFeatures).toEqual([KEY]);
  });

  it('should refuse myFeatures to a reseller token', async () => {
    const res = await asReseller(MY_FEATURES, {});

    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
  });

  it('should answer featureOffer with null for a catalogue key and refuse an unknown key', async () => {
    const known = await ask<{ featureOffer: null }>(
      locked,
      'query ($f: String!) { featureOffer(feature: $f) { feature } }',
      { f: KEY },
    );
    const unknown = await ask(
      locked,
      'query ($f: String!) { featureOffer(feature: $f) { feature } }',
      { f: 'bulk_sms' },
    );

    expect(known.errors).toBeUndefined();
    expect(known.data?.featureOffer).toBeNull();
    expect(unknown.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('should let an institute whose plan has the key use report cards', async () => {
    const res = await ask<{ reportCards: unknown[] }>(unlocked, REPORT_CARDS, {
      y: randomUUID(),
    });

    expect(res.errors).toBeUndefined();
    expect(res.data?.reportCards).toEqual([]);
  });

  it('should refuse an institute without a subscription with FEATURE_NOT_AVAILABLE', async () => {
    expectFeatureRefused(await ask(unsubscribed, REPORT_CARDS, { y: randomUUID() }));
    expectFeatureRefused(await ask(unsubscribed, DELETE_REPORT_CARD, { id: randomUUID() }));
  });

  it('should refuse a plan input with a key the catalogue does not have', async () => {
    const created = await asReseller(CREATE_PLAN, {
      input: {
        name: { en: 'Unknown key plan' },
        code: `UNKNOWN-${randomUUID().slice(0, 8)}`,
        interval: 'MONTHLY',
        amount: '0',
        entitlements: { ...LIMITS, features: ['bulk_sms'] },
      },
    });
    const updated = await setPlanFeatures(lockedPlan.planId, [KEY, KEY]);

    expect(created.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(updated.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('should refuse report cards on a plan without the key and unlock them as soon as the plan gains it', async () => {
    // Refused, while the basic part of examinations still answers.
    expectFeatureRefused(await ask(locked, REPORT_CARDS, { y: randomUUID() }));
    expectFeatureRefused(await ask(locked, DELETE_REPORT_CARD, { id: randomUUID() }));
    const topics = await ask<{ subjectTopics: unknown[] }>(locked, SUBJECT_TOPICS, {
      s: randomUUID(),
    });
    expect(topics.errors).toBeUndefined();
    expect(topics.data?.subjectTopics).toEqual([]);
    // The refusal came through the cache, which the plan edit must drop.
    expect(await redis.get(entitlementCacheKey(locked.tenantId))).not.toBeNull();

    const emit = vi.spyOn(result.app.get(EventBusService), 'emit');
    const updated = await setPlanFeatures(lockedPlan.planId, [KEY]);
    expect(updated.errors).toBeUndefined();

    expect(emit).toHaveBeenCalledWith('BILLING.plan.entitlements_changed', {
      planId: lockedPlan.planId,
      tenantId: locked.tenantId,
    });
    expect(emit).not.toHaveBeenCalledWith(
      'BILLING.plan.entitlements_changed',
      expect.objectContaining({ tenantId: unlocked.tenantId }),
    );
    const cards = await ask<{ reportCards: unknown[] }>(locked, REPORT_CARDS, { y: randomUUID() });
    expect(cards.errors).toBeUndefined();
    expect(cards.data?.reportCards).toEqual([]);
    const deleted = await ask(locked, DELETE_REPORT_CARD, { id: randomUUID() });
    expect(deleted.errors?.[0]?.extensions?.code).toBe(ErrorCode.NOT_FOUND);
    const mine = await ask<{ myFeatures: string[] }>(locked, MY_FEATURES);
    expect(mine.data?.myFeatures).toEqual([KEY]);
    emit.mockRestore();
  });

  it('should tell no institute when an update leaves the entitlements as they were', async () => {
    const emit = vi.spyOn(result.app.get(EventBusService), 'emit');

    const updated = await setPlanFeatures(unlockedPlan.planId, [KEY]);

    expect(updated.errors).toBeUndefined();
    expect(emit).not.toHaveBeenCalledWith('BILLING.plan.entitlements_changed', expect.anything());
    emit.mockRestore();
  });
});
