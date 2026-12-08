/**
 * The TC workflows (ROV-161, ROV-274, PRD §5.1).
 *
 * TCIssuanceWorkflow: step 1, request validation, fixes the institute's clearance departments on
 * the request. When no department is asked it goes on to step 3, data population. Otherwise it
 * ends with the request in CLEARANCE_PENDING: each department records its decision by hand
 * (`recordTcClearance`), which can take weeks, and the last one starts TCDataPopulationWorkflow.
 * Steps 4 (approval) and 5 (issue, PDF) are the approveTC and issueTC mutations.
 *
 * Task queue: tc-issuance
 */
import { proxyActivities } from '@temporalio/workflow';
import type {
  TCDataPopulationInput,
  TCIssuanceActivities,
  TCIssuanceInput,
  TCIssuanceResult,
} from './tc-issuance.types.ts';

const activities = proxyActivities<TCIssuanceActivities>({
  startToCloseTimeout: '30 seconds',
  retry: {
    maximumAttempts: 3,
    initialInterval: '1 second',
    backoffCoefficient: 2,
  },
});

async function populate(input: TCDataPopulationInput): Promise<TCIssuanceResult> {
  const { tenantId, tcRegisterId, studentProfileId } = input;
  const populated = await activities.populateTcData(tenantId, tcRegisterId, studentProfileId);
  // The principal approves (approveTC) and the office issues (issueTC); PRD §5.1 Step 4.
  return {
    status: populated ? 'GENERATED' : 'CANCELLED',
    tcRegisterId,
    tcSerialNumber: null,
  };
}

export async function TCIssuanceWorkflow(input: TCIssuanceInput): Promise<TCIssuanceResult> {
  const { tenantId, tcRegisterId, studentProfileId, skipClearance } = input;

  const outcome = await activities.validateRequest(
    tenantId,
    tcRegisterId,
    studentProfileId,
    skipClearance ?? false,
  );
  if (outcome === 'STOPPED') {
    return { status: 'CANCELLED', tcRegisterId, tcSerialNumber: null };
  }
  if (outcome === 'CLEARANCE_PENDING') {
    return { status: 'CLEARANCE_PENDING', tcRegisterId, tcSerialNumber: null };
  }
  return populate({ tenantId, tcRegisterId, studentProfileId });
}

/** Step 3 alone, for a request whose last department has just cleared it. */
export async function TCDataPopulationWorkflow(
  input: TCDataPopulationInput,
): Promise<TCIssuanceResult> {
  return populate(input);
}
