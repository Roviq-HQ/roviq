/** Where the worker bundles the data erasure workflows from; a function so tests can replace it. */
export function dataErasureWorkflowsPath(): string {
  return require.resolve('./data-erasure.workflows');
}
