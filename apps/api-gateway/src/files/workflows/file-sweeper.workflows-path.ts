import { workflowsPathBeside } from '@roviq/temporal';

/** Where the worker bundles the sweeper workflow from; a function so tests can replace it. */
export function fileSweeperWorkflowsPath(): string {
  return workflowsPathBeside(import.meta, 'file-sweeper.workflow');
}
