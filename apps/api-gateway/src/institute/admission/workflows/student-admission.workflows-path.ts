import { workflowsPathBeside } from '@roviq/temporal';

/** Where the worker bundles the admission workflows from; a function so tests can replace it. */
export function studentAdmissionWorkflowsPath(): string {
  return workflowsPathBeside(import.meta, 'admission.workflows');
}
