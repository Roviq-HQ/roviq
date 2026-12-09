/** Redis key of an institute's cached limits and feature grants, keyed by institute id. */
export const ENTITLEMENTS_CACHE_PREFIX = 'entitlements:';

export function entitlementCacheKey(tenantId: string): string {
  return `${ENTITLEMENTS_CACHE_PREFIX}${tenantId}`;
}
