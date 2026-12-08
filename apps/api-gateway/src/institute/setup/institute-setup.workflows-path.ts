import { workflowsPathBeside } from '@roviq/temporal';

/** Where the worker bundles the setup workflow from; a function so tests can replace it. */
export function instituteSetupWorkflowsPath(): string {
  return workflowsPathBeside(import.meta, 'institute-setup.workflow');
}
