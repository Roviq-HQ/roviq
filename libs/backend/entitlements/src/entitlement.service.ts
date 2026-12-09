import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BusinessException,
  DEFAULT_ENTITLEMENTS,
  ErrorCode,
  FEATURE_KEYS,
  type FeatureGrantInput,
  type FeatureKey,
  type FeatureLimits,
  NO_FEATURE_GRANTS,
  resolveFeatures,
  SUBSCRIPTION_READER,
  type SubscriptionReader,
  UNLIMITED_ENTITLEMENTS,
} from '@roviq/common-types';
import { REDIS_CLIENT } from '@roviq/redis';
import type { Redis } from 'ioredis';
import { entitlementCacheKey } from './entitlement-cache-key.ts';

const CACHE_TTL_SECONDS = 300; // 5 minutes

/** What Redis holds for an institute. Grants are resolved on read, so an expiry takes effect. */
interface CachedEntitlements {
  limits: FeatureLimits;
  grants: FeatureGrantInput;
}

@Injectable()
export class EntitlementService {
  private readonly logger = new Logger(EntitlementService.name);
  private readonly eeEnabled: boolean;

  constructor(
    private readonly config: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Optional() @Inject(SUBSCRIPTION_READER) private readonly reader?: SubscriptionReader,
  ) {
    this.eeEnabled = this.config.get('ROVIQ_EE') === 'true';
  }

  /**
   * Get entitlements for a tenant.
   * - EE disabled → UNLIMITED_ENTITLEMENTS
   * - EE enabled → Redis cache (5min TTL) → SubscriptionReader fallback
   * - EE enabled, no active subscription → DEFAULT_ENTITLEMENTS
   */
  async getEntitlements(tenantId: string): Promise<FeatureLimits> {
    if (!this.eeEnabled || !this.reader) {
      return UNLIMITED_ENTITLEMENTS;
    }

    return (await this.load(tenantId, this.reader)).limits;
  }

  /**
   * The paid feature keys an institute has now. EE disabled: every key. EE enabled: the plan's
   * keys, with add-ons and overrides; none without a subscription.
   */
  async getFeatures(tenantId: string): Promise<readonly FeatureKey[]> {
    if (!this.eeEnabled || !this.reader) {
      return FEATURE_KEYS;
    }
    const { grants } = await this.load(tenantId, this.reader);
    return resolveFeatures(grants, new Date());
  }

  async hasFeature(tenantId: string, key: FeatureKey): Promise<boolean> {
    return (await this.getFeatures(tenantId)).includes(key);
  }

  /** Refuses with FEATURE_NOT_AVAILABLE when the institute does not have the key. */
  async assertFeature(tenantId: string, key: FeatureKey): Promise<void> {
    if (!(await this.hasFeature(tenantId, key))) {
      throw new BusinessException(
        ErrorCode.FEATURE_NOT_AVAILABLE,
        'This feature is not included in the institute plan',
        { feature: key },
      );
    }
  }

  private async load(tenantId: string, reader: SubscriptionReader): Promise<CachedEntitlements> {
    const cacheKey = entitlementCacheKey(tenantId);
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as Partial<CachedEntitlements>;
      // A value written before grants were cached has neither field: read it again.
      if (parsed.limits && parsed.grants) {
        return { limits: parsed.limits, grants: parsed.grants };
      }
    }

    const sub = await reader.findActiveByTenant(tenantId);
    const value: CachedEntitlements = sub
      ? {
          limits: sub.plan.entitlements,
          grants: {
            plan: sub.plan.entitlements.features,
            addons: sub.addonFeatures,
            overrides: sub.featureOverrides,
          },
        }
      : { limits: DEFAULT_ENTITLEMENTS, grants: NO_FEATURE_GRANTS };

    await this.redis.setex(cacheKey, CACHE_TTL_SECONDS, JSON.stringify(value));
    return value;
  }

  /**
   * Check if a resource limit is within entitlements.
   * Returns true if within limit (or unlimited).
   */
  async checkLimit(
    tenantId: string,
    resource: keyof Pick<FeatureLimits, 'maxStudents' | 'maxStaff' | 'maxStorageMb'>,
    currentCount: number,
  ): Promise<boolean> {
    const entitlements = await this.getEntitlements(tenantId);
    const limit = entitlements[resource];
    // null = unlimited
    if (limit === null) return true;
    return currentCount < limit;
  }

  /** Bytes of file storage the institute's plan allows; null means no limit. */
  async storageLimitBytes(tenantId: string): Promise<number | null> {
    const { maxStorageMb } = await this.getEntitlements(tenantId);
    return maxStorageMb === null ? null : maxStorageMb * 1024 * 1024;
  }

  /** Invalidate cached entitlements for a tenant (called on subscription changes) */
  async invalidateCache(tenantId: string): Promise<void> {
    const cacheKey = entitlementCacheKey(tenantId);
    await this.redis.del(cacheKey);
    this.logger.debug(`Invalidated entitlements cache for tenant ${tenantId}`);
  }
}
