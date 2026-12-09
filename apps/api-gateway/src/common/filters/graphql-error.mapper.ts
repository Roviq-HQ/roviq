import { HttpException, HttpStatus } from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { GraphQLError, type GraphQLFormattedError } from 'graphql';

const INTERNAL_MESSAGE = 'Internal server error';

const STATUS_FALLBACK_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.BAD_REQUEST,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.UNAUTHENTICATED,
  [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
  [HttpStatus.CONFLICT]: ErrorCode.CONFLICT,
  [HttpStatus.UNPROCESSABLE_ENTITY]: ErrorCode.UNPROCESSABLE_ENTITY,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.TOO_MANY_REQUESTS,
};

export interface StructuredError {
  message: string;
  code: string;
  statusCode: number;
  /** `BusinessException.details`; never overrides `code` or `statusCode`. */
  details: Readonly<Record<string, string>>;
}

function readMessage(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'object' && 'message' in response && Array.isArray(response.message)) {
    return response.message.join('; ');
  }
  return exception.message;
}

export function toStructuredError(exception: unknown): StructuredError {
  // Not a NestJS class, so it is recognised before the HttpException test below.
  if (exception instanceof BusinessException) {
    const { message, code, statusCode, details } = exception;
    return { message, code, statusCode, details };
  }

  if (!(exception instanceof HttpException)) {
    return {
      message: INTERNAL_MESSAGE,
      code: ErrorCode.INTERNAL_ERROR,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      details: {},
    };
  }

  const statusCode = exception.getStatus();
  const code =
    STATUS_FALLBACK_CODE[statusCode] ??
    (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR
      ? ErrorCode.INTERNAL_ERROR
      : ErrorCode.BAD_REQUEST);

  return { message: readMessage(exception), code, statusCode, details: {} };
}

/** True when the failure is a server fault whose details must be logged, not shown. */
export function isServerFault(exception: unknown): boolean {
  if (exception instanceof BusinessException) {
    return exception.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR;
  }
  return (
    !(exception instanceof HttpException) ||
    exception.getStatus() >= HttpStatus.INTERNAL_SERVER_ERROR
  );
}

/**
 * For a route NestJS answers itself: its filter knows only its own HttpException, so a coded
 * refusal is given that shape, with the body `{ statusCode, error, message }`.
 */
export function toHttpException(exception: unknown): unknown {
  if (!(exception instanceof BusinessException)) return exception;
  const { statusCode, code, message } = exception;
  return new HttpException({ statusCode, error: code, message }, statusCode, { cause: exception });
}

export function toGraphQLError(exception: unknown): GraphQLError {
  const { message, code, statusCode, details } = toStructuredError(exception);
  return new GraphQLError(message, {
    extensions: { ...details, code, statusCode },
    // Keeps the throw site in dev stacktraces; never serialized to clients.
    originalError: exception instanceof Error ? exception : undefined,
  });
}

// `instanceof GraphQLError` breaks when graphql is loaded twice (its CJS and
// ESM builds under Vitest), so identify it the way graphql-js does.
function isGraphQLError(value: unknown): value is GraphQLError {
  return (
    value instanceof Error && Object.prototype.toString.call(value) === '[object GraphQLError]'
  );
}

/** graphql-js wraps whatever a resolver threw in a located GraphQLError. */
function unwrapResolverError(error: unknown): unknown {
  return isGraphQLError(error) && error.path && error.originalError ? error.originalError : error;
}

export interface GraphqlErrorFormatterOptions {
  /** Called for server faults that never passed through `GraphqlExceptionFilter` (field resolvers, field middleware). */
  onUnhandled: (thrown: unknown) => void;
}

/**
 * Apollo `formatError`: the last stop for every error on the HTTP transport.
 * Errors already shaped by the filter, and graphql-js / Apollo request errors,
 * pass through; anything else is mapped here so no path leaks raw internals.
 */
export function createGraphqlErrorFormatter({ onUnhandled }: GraphqlErrorFormatterOptions) {
  return (formatted: GraphQLFormattedError, error: unknown): GraphQLFormattedError => {
    const thrown = unwrapResolverError(error);
    if (isGraphQLError(thrown)) return formatted;

    if (isServerFault(thrown)) onUnhandled(thrown);

    const { message, code, statusCode, details } = toStructuredError(thrown);
    const stacktrace = formatted.extensions?.stacktrace;
    return {
      message,
      ...(formatted.locations ? { locations: formatted.locations } : {}),
      ...(formatted.path ? { path: formatted.path } : {}),
      extensions: { ...details, code, statusCode, ...(stacktrace ? { stacktrace } : {}) },
    };
  };
}
