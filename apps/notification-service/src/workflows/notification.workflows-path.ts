import { workflowsPathBeside } from '@roviq/temporal';

/** Where the worker bundles the notification workflows from; a function so tests can replace it. */
export function notificationWorkflowsPath(): string {
  return workflowsPathBeside(import.meta, 'notification.workflows');
}
