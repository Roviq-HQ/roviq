/** The two fields of a GraphQL error this needs, so that the library imports no GraphQL package. */
export interface FormattableGraphQLError {
  readonly message?: string;
  readonly extensions?: Readonly<Record<string, unknown>>;
}

/**
 * Format a `GraphQLFormattedError` for test failure output and Console
 * Guardian reports: `<message> [<extensions.code>]`, or `[NO_CODE]` when the
 * error carries no code.
 */
export function formatGraphQLError(err: FormattableGraphQLError): string {
  const code = typeof err.extensions?.code === 'string' ? err.extensions.code : 'NO_CODE';
  return `${err.message ?? ''} [${code}]`;
}
