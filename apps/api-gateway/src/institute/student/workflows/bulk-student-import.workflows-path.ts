import { workflowsPathBeside } from '@roviq/temporal';

/** Where the worker bundles the import workflow from; a function so tests can replace it. */
export function bulkStudentImportWorkflowsPath(): string {
  return workflowsPathBeside(import.meta, 'bulk-student-import.workflow');
}
