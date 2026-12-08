import { workflowsPathBeside } from '@roviq/temporal';

/** Where the worker bundles the export workflow from; a function so tests can replace it. */
export function complianceExportWorkflowsPath(): string {
  return workflowsPathBeside(import.meta, 'compliance-export.workflow');
}
