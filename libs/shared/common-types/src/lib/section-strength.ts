/**
 * An institute's section size rules when its settings hold none: the database column default,
 * the gateway's fallback and the settings form's starting values.
 */
export const DEFAULT_SECTION_STRENGTH_NORMS = {
  optimal: 40,
  hardMax: 45,
  exemptionAllowed: true,
} as const;
