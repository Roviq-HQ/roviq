import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_ENTITLEMENTS,
  ErrorCode,
  FEATURE_KEYS,
  type FeatureLimits,
  type SubscriptionEntitlements,
  type SubscriptionReader,
  UNLIMITED_ENTITLEMENTS,
} from '@roviq/common-types';
import { createMock } from '@roviq/testing';
import type { Redis } from 'ioredis';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntitlementService } from '../entitlement.service.ts';

const TENANT_ID = '00000000-0000-7000-a000-000000000001';
const CACHE_KEY = `entitlements:${TENANT_ID}`;
const MB = 1024 * 1024;
const KEY = 'examination.report_cards';
const PLAN: FeatureLimits = {
  maxStudents: 100,
  maxStaff: 10,
  maxStorageMb: 512,
  auditLogRetentionDays: 90,
  features: [],
};

const subscriptionOn = (entitlements: FeatureLimits): SubscriptionEntitlements => ({
  plan: { entitlements },
  addonFeatures: [],
  featureOverrides: [],
});

describe('EntitlementService', () => {
  let cache: Map<string, string>;
  let redis: Redis;
  let findActiveByTenant: ReturnType<typeof vi.fn<SubscriptionReader['findActiveByTenant']>>;

  const build = (ee: boolean, withReader = true) =>
    new EntitlementService(
      new ConfigService({ ROVIQ_EE: ee ? 'true' : 'false' }),
      redis,
      withReader ? { findActiveByTenant } : undefined,
    );

  beforeEach(() => {
    cache = new Map();
    redis = createMock<Redis>({
      get: vi.fn(async (key: string) => cache.get(key) ?? null),
      setex: vi.fn(async (key: string, _ttl: number, value: string) => {
        cache.set(key, value);
        return 'OK' as const;
      }),
    });
    findActiveByTenant = vi
      .fn<SubscriptionReader['findActiveByTenant']>()
      .mockResolvedValue(subscriptionOn(PLAN));
  });

  it('should set no limits when EE is off, without reading subscriptions', async () => {
    const service = build(false);

    await expect(service.getEntitlements(TENANT_ID)).resolves.toEqual(UNLIMITED_ENTITLEMENTS);
    await expect(service.storageLimitBytes(TENANT_ID)).resolves.toBeNull();
    expect(findActiveByTenant).not.toHaveBeenCalled();
  });

  it("should give the storage of the institute's plan in bytes", async () => {
    await expect(build(true).storageLimitBytes(TENANT_ID)).resolves.toBe(512 * MB);
  });

  it('should give an institute without a subscription the default allowance, not unlimited', async () => {
    findActiveByTenant.mockResolvedValue(null);

    await expect(build(true).storageLimitBytes(TENANT_ID)).resolves.toBe(
      (DEFAULT_ENTITLEMENTS.maxStorageMb ?? 0) * MB,
    );
  });

  it('should give no limit for a plan whose storage is unlimited', async () => {
    findActiveByTenant.mockResolvedValue(subscriptionOn({ ...PLAN, maxStorageMb: null }));

    await expect(build(true).storageLimitBytes(TENANT_ID)).resolves.toBeNull();
  });

  it('should read the subscription once and answer from the cache after that', async () => {
    const service = build(true);

    await service.getEntitlements(TENANT_ID);
    await service.getFeatures(TENANT_ID);

    expect(findActiveByTenant).toHaveBeenCalledTimes(1);
  });

  it('should cache the limits and the grants side by side', async () => {
    findActiveByTenant.mockResolvedValue({
      plan: { entitlements: { ...PLAN, features: [KEY] } },
      addonFeatures: [],
      featureOverrides: [{ key: KEY, mode: 'REVOKE', expiresAt: null }],
    });

    await build(true).getEntitlements(TENANT_ID);

    expect(JSON.parse(cache.get(CACHE_KEY) ?? 'null')).toEqual({
      limits: { ...PLAN, features: [KEY] },
      grants: {
        plan: [KEY],
        addons: [],
        overrides: [{ key: KEY, mode: 'REVOKE', expiresAt: null }],
      },
    });
  });

  it('should read the subscription again when the cache holds limits without grants', async () => {
    // The shape written before feature keys were cached.
    cache.set(CACHE_KEY, JSON.stringify(PLAN));
    findActiveByTenant.mockResolvedValue(subscriptionOn({ ...PLAN, features: [KEY] }));

    await expect(build(true).getFeatures(TENANT_ID)).resolves.toEqual([KEY]);
    expect(findActiveByTenant).toHaveBeenCalledTimes(1);
    await expect(build(true).getEntitlements(TENANT_ID)).resolves.toEqual({
      ...PLAN,
      features: [KEY],
    });
  });

  describe('features', () => {
    it('should give every catalogue key when EE is off, without reading subscriptions', async () => {
      await expect(build(false).getFeatures(TENANT_ID)).resolves.toEqual(FEATURE_KEYS);
      expect(findActiveByTenant).not.toHaveBeenCalled();
    });

    it('should give every catalogue key when no subscription reader is wired', async () => {
      await expect(build(true, false).getFeatures(TENANT_ID)).resolves.toEqual(FEATURE_KEYS);
    });

    it('should give no key to an institute without a subscription', async () => {
      findActiveByTenant.mockResolvedValue(null);

      await expect(build(true).getFeatures(TENANT_ID)).resolves.toEqual([]);
    });

    it("should give the keys of the institute's plan, without keys the catalogue lacks", async () => {
      findActiveByTenant.mockResolvedValue(
        subscriptionOn({ ...PLAN, features: ['bulk_sms', KEY] }),
      );

      await expect(build(true).getFeatures(TENANT_ID)).resolves.toEqual([KEY]);
    });

    it('should answer hasFeature from the plan', async () => {
      findActiveByTenant.mockResolvedValue(subscriptionOn({ ...PLAN, features: [KEY] }));

      await expect(build(true).hasFeature(TENANT_ID, KEY)).resolves.toBe(true);
    });

    it('should refuse assertFeature with FEATURE_NOT_AVAILABLE naming the key', async () => {
      await expect(build(true).assertFeature(TENANT_ID, KEY)).rejects.toMatchObject({
        code: ErrorCode.FEATURE_NOT_AVAILABLE,
        details: { feature: KEY },
      });
    });

    it('should pass assertFeature for a key the plan has', async () => {
      findActiveByTenant.mockResolvedValue(subscriptionOn({ ...PLAN, features: [KEY] }));

      await expect(build(true).assertFeature(TENANT_ID, KEY)).resolves.toBeUndefined();
    });
  });
});
