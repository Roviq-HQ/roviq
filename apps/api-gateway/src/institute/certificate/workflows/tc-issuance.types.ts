/**
 * Types for the TC workflows (ROV-161, ROV-274).
 *
 *   1. Request validation: the institute's clearance departments are fixed on the request
 *   2. Department clearances: people record them (`recordTcClearance`), no workflow waits
 *   3. TC data population (20 CBSE fields snapshot), started when the last department clears
 *   4. Approval and 5. issuance are mutations
 */

/**
 * Default task queue of TCIssuanceWorkflow. `TEMPORAL_TC_TASK_QUEUE` overrides it (CE-002);
 * the service that starts the workflow and the worker read the same variable.
 */
export const DEFAULT_TC_TASK_QUEUE = 'tc-issuance';

// ── Workflow input ────────────────────────────────────────

export interface TCIssuanceInput {
  tenantId: string;
  tcRegisterId: string;
  studentProfileId: string;
  academicYearId: string;
  reason: string;
  requestedBy: string;
  /** Asks no department: the request goes straight on to data population. */
  skipClearance?: boolean;
}

// ── CBSE TC Data — 20 prescribed fields ──────────────────

import type { CbseTcData } from '@roviq/common-types';

export type { CbseTcData };

/** Input of TCDataPopulationWorkflow, started once every department has cleared the TC. */
export interface TCDataPopulationInput {
  tenantId: string;
  tcRegisterId: string;
  studentProfileId: string;
}

/** The workflow id of a TC's data population: one run per TC, however often it is asked for. */
export function tcDataPopulationWorkflowId(tcRegisterId: string): string {
  return `tc-populate:${tcRegisterId}`;
}

// ── Activity results ──────────────────────────────────────

/**
 * Where validation left the request. STOPPED: it was cancelled meanwhile. CLEARANCE_PENDING:
 * departments decide by hand. CLEARANCE_COMPLETE: no department is asked.
 */
export type TCValidationOutcome = 'STOPPED' | 'CLEARANCE_PENDING' | 'CLEARANCE_COMPLETE';

export interface TCPopulateResult {
  tcData: CbseTcData;
}

// ── Workflow result ───────────────────────────────────────

export type TCWorkflowStatus =
  | 'CLEARANCE_PENDING'
  | 'CLEARANCE_COMPLETE'
  | 'GENERATED'
  | 'APPROVED'
  | 'ISSUED'
  // The TC was cancelled while the workflow ran
  | 'CANCELLED'
  | 'FAILED';

export interface TCIssuanceResult {
  status: TCWorkflowStatus;
  tcRegisterId: string;
  tcSerialNumber: string | null;
}

// ── Activities interface ──────────────────────────────────

export interface TCIssuanceActivities {
  /**
   * Step 1: Validate the student's status and fix the institute's clearance departments on the
   * request, one undecided entry each. With none (or `skipClearance`) the request is
   * CLEARANCE_COMPLETE at once.
   */
  validateRequest(
    tenantId: string,
    tcRegisterId: string,
    studentProfileId: string,
    skipClearance: boolean,
  ): Promise<TCValidationOutcome>;

  /** Step 3: Populate tc_data with all 20 CBSE fields. Null when the TC was cancelled meanwhile. */
  populateTcData(
    tenantId: string,
    tcRegisterId: string,
    studentProfileId: string,
  ): Promise<TCPopulateResult | null>;
}
