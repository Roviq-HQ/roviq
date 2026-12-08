import { workflowsPathBeside } from '@roviq/temporal';

/** Where the worker bundles the TC workflow from; a function so tests can replace it. */
export function tcIssuanceWorkflowsPath(): string {
  return workflowsPathBeside(import.meta, 'tc-issuance.workflow');
}
