// ─── DataErasureStatus ────────────────────────────────────────────────────────

export const DATA_ERASURE_STATUS_VALUES = [
  // Recorded, nobody has decided yet
  'PENDING',
  // Approved; what is erased is fixed, the run has not started
  'APPROVED',
  // The run is erasing
  'IN_PROGRESS',
  // Everything that was fixed at approval is erased or reported as kept
  'COMPLETED',
  // The run stopped; what it erased stays erased, and it can be run again
  'FAILED',
  // The institute refused, with a reason
  'REJECTED',
  // Taken back before a decision
  'WITHDRAWN',
] as const;

export type DataErasureStatus = (typeof DATA_ERASURE_STATUS_VALUES)[number];

export const DataErasureStatus = Object.fromEntries(
  DATA_ERASURE_STATUS_VALUES.map((v) => [v, v]),
) as { readonly [K in DataErasureStatus]: K };

// ─── DataErasureChannel ───────────────────────────────────────────────────────

export const DATA_ERASURE_CHANNEL_VALUES = [
  // A guardian asked in the portal
  'PORTAL',
  // Staff recorded a request that came on paper or in person
  'WRITTEN',
] as const;

export type DataErasureChannel = (typeof DATA_ERASURE_CHANNEL_VALUES)[number];

export const DataErasureChannel = Object.fromEntries(
  DATA_ERASURE_CHANNEL_VALUES.map((v) => [v, v]),
) as { readonly [K in DataErasureChannel]: K };

// ─── ErasureStudentState ──────────────────────────────────────────────────────

export const ERASURE_STUDENT_STATE_VALUES = [
  // The student is studying here (a suspension included)
  'ENROLLED',
  // The student has left the institute
  'LEFT',
] as const;

export type ErasureStudentState = (typeof ERASURE_STUDENT_STATE_VALUES)[number];

export const ErasureStudentState = Object.fromEntries(
  ERASURE_STUDENT_STATE_VALUES.map((v) => [v, v]),
) as { readonly [K in ErasureStudentState]: K };

// ─── ErasureRunStart ──────────────────────────────────────────────────────────

export const ERASURE_RUN_START_VALUES = [
  // A run began
  'STARTED',
  // A run of the request is going
  'ALREADY_RUNNING',
  // Approved, and the run could not be started now
  'NOT_STARTED',
] as const;

export type ErasureRunStart = (typeof ERASURE_RUN_START_VALUES)[number];

export const ErasureRunStart = Object.fromEntries(ERASURE_RUN_START_VALUES.map((v) => [v, v])) as {
  readonly [K in ErasureRunStart]: K;
};
