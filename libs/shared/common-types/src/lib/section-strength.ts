/**
 * An institute's section size rules when its settings hold none: the database column default,
 * the gateway's fallback and the settings form's starting values.
 */
export const DEFAULT_SECTION_STRENGTH_NORMS = {
  optimal: 40,
  hardMax: 45,
  exemptionAllowed: true,
} as const;

/**
 * Longest reason kept for placing a student in a section at its hard maximum, in code points,
 * as PostgreSQL's `length()` counts them in the column's CHECK.
 */
export const CAPACITY_OVERRIDE_REASON_MAX = 500;
