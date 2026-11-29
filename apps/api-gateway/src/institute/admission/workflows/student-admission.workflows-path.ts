/** Where the worker bundles the admission workflows from; a function so tests can replace it. */
export function studentAdmissionWorkflowsPath(): string {
  return require.resolve('./admission.workflows');
}
