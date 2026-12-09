/**
 * Paid parts of the product. The basic part of every feature is open to every institute and has
 * no key; a key names something sold on top. A key is `feature` or `feature.part`, lower snake
 * case. Once a plan has been sold with a key, the key is never renamed.
 */
export const FEATURE_KEYS = ['examination.report_cards'] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

const KNOWN_KEYS: ReadonlySet<string> = new Set(FEATURE_KEYS);

export function isFeatureKey(value: string): value is FeatureKey {
  return KNOWN_KEYS.has(value);
}

/** One institute's switch for one key, whatever its plan says. */
export interface FeatureOverride {
  key: string;
  mode: 'GRANT' | 'REVOKE';
  /** ISO timestamp after which the override no longer counts; null means until removed. */
  expiresAt: string | null;
}

/** Everything that can give or take a key for one institute. */
export interface FeatureGrantInput {
  /** `entitlements.features` of the plan the institute is subscribed to; empty without one. */
  plan: readonly string[];
  /** Keys of the institute's active add-ons. */
  addons: readonly string[];
  overrides: readonly FeatureOverride[];
}

export const NO_FEATURE_GRANTS: FeatureGrantInput = { plan: [], addons: [], overrides: [] };

/**
 * The keys an institute has at `now`: plan, add-ons and granting overrides, less revoking
 * overrides. A key the catalogue does not have is dropped, and so is a `feature.part` whose
 * `feature` is itself a key the institute lacks. The result is in catalogue order.
 */
export function resolveFeatures(input: FeatureGrantInput, now: Date): FeatureKey[] {
  const live = input.overrides.filter(
    (o) => o.expiresAt === null || new Date(o.expiresAt).getTime() > now.getTime(),
  );
  const granted = new Set<string>([
    ...input.plan,
    ...input.addons,
    ...live.filter((o) => o.mode === 'GRANT').map((o) => o.key),
  ]);
  for (const o of live) {
    if (o.mode === 'REVOKE') granted.delete(o.key);
  }
  return FEATURE_KEYS.filter((key) => {
    if (!granted.has(key)) return false;
    const [parent] = key.split('.');
    return parent === key || !KNOWN_KEYS.has(parent) || granted.has(parent);
  });
}
