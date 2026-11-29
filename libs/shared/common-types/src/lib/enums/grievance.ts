// ─── GrievanceCategory ────────────────────────────────────────────────────────

export const GRIEVANCE_CATEGORY_VALUES = [
  // Asking to see the data the institute holds
  'ACCESS',
  // Asking for a wrong or outdated value to be corrected
  'CORRECTION',
  // Asking for data to be erased
  'ERASURE',
  // About a consent that was given or withdrawn
  'CONSENT',
  // Any other concern about personal data
  'OTHER',
] as const;

export type GrievanceCategory = (typeof GRIEVANCE_CATEGORY_VALUES)[number];

export const GrievanceCategory = Object.fromEntries(
  GRIEVANCE_CATEGORY_VALUES.map((v) => [v, v]),
) as { readonly [K in GrievanceCategory]: K };

// ─── GrievanceStatus ──────────────────────────────────────────────────────────

export const GRIEVANCE_STATUS_VALUES = [
  // Raised, nobody has taken it up yet
  'OPEN',
  // The institute is working on it
  'IN_PROGRESS',
  // The institute has answered; the answer and the row no longer change
  'RESOLVED',
] as const;

export type GrievanceStatus = (typeof GRIEVANCE_STATUS_VALUES)[number];

export const GrievanceStatus = Object.fromEntries(GRIEVANCE_STATUS_VALUES.map((v) => [v, v])) as {
  readonly [K in GrievanceStatus]: K;
};
