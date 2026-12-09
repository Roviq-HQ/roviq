import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { GraphQLError, type GraphQLFormattedError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';
import {
  createGraphqlErrorFormatter,
  isServerFault,
  toGraphQLError,
  toHttpException,
  toStructuredError,
} from '../graphql-error.mapper.ts';

describe('toStructuredError', () => {
  it('should use the BusinessException code and its mapped status', () => {
    const result = toStructuredError(
      new BusinessException(ErrorCode.PASSKEY_CHALLENGE_EXPIRED, 'Challenge expired or not found'),
    );

    expect(result).toEqual({
      message: 'Challenge expired or not found',
      code: 'PASSKEY_CHALLENGE_EXPIRED',
      statusCode: 400,
      details: {},
    });
  });

  it.each([
    [new BadRequestException('bad'), 'BAD_REQUEST', 400],
    [new UnauthorizedException(), 'UNAUTHENTICATED', 401],
    [new ForbiddenException('nope'), 'FORBIDDEN', 403],
    [new NotFoundException('gone'), 'NOT_FOUND', 404],
    [new ConflictException('dup'), 'CONFLICT', 409],
    [new UnprocessableEntityException('rule'), 'UNPROCESSABLE_ENTITY', 422],
    [new HttpException('slow down', 429), 'TOO_MANY_REQUESTS', 429],
    [new HttpException('teapot', 418), 'BAD_REQUEST', 418],
    [new InternalServerErrorException('boom'), 'INTERNAL_ERROR', 500],
  ])('should derive the code from the HTTP status for %s', (exception, code, statusCode) => {
    expect(toStructuredError(exception)).toEqual({
      message: exception.message,
      code,
      statusCode,
      details: {},
    });
  });

  it('should join class-validator message arrays', () => {
    const result = toStructuredError(
      new BadRequestException({ message: ['name should not be empty', 'code must be a string'] }),
    );

    expect(result.message).toBe('name should not be empty; code must be a string');
  });

  it('should mask non-HTTP errors so internals never reach the client', () => {
    const result = toStructuredError(new Error('relation "users" does not exist'));

    expect(result).toEqual({
      message: 'Internal server error',
      code: 'INTERNAL_ERROR',
      statusCode: 500,
      details: {},
    });
  });

  it('should mask thrown non-Error values', () => {
    expect(toStructuredError('raw string')).toEqual({
      message: 'Internal server error',
      code: 'INTERNAL_ERROR',
      statusCode: 500,
      details: {},
    });
  });
});

describe('isServerFault', () => {
  it('should treat non-HTTP errors and 5xx as server faults', () => {
    expect(isServerFault(new Error('boom'))).toBe(true);
    expect(isServerFault(new InternalServerErrorException())).toBe(true);
  });

  it('should treat 4xx as client faults', () => {
    expect(isServerFault(new ForbiddenException())).toBe(false);
    expect(isServerFault(new BusinessException(ErrorCode.INVALID_CREDENTIALS, 'x'))).toBe(false);
  });

  it('should treat a coded exception whose status is 5xx as a server fault', () => {
    expect(isServerFault(new BusinessException(ErrorCode.FILE_SCAN_UNAVAILABLE, 'x'))).toBe(true);
  });
});

describe('toHttpException', () => {
  it('should give a coded exception the HTTP status and body of its code', () => {
    const refusal = new BusinessException(ErrorCode.NOT_FOUND, 'Record not found', { id: 'x' });

    const converted = toHttpException(refusal);

    expect(converted).toBeInstanceOf(HttpException);
    const http = converted as HttpException;
    expect(http.getStatus()).toBe(404);
    expect(http.getResponse()).toEqual({
      statusCode: 404,
      error: 'NOT_FOUND',
      message: 'Record not found',
    });
    expect(http.cause).toBe(refusal);
  });

  it('should return anything else as it is', () => {
    const forbidden = new ForbiddenException();
    const boom = new Error('boom');

    expect(toHttpException(forbidden)).toBe(forbidden);
    expect(toHttpException(boom)).toBe(boom);
    expect(toHttpException('text')).toBe('text');
  });
});

describe('toGraphQLError', () => {
  it('should expose only code and statusCode in extensions', () => {
    const error = toGraphQLError(
      new BusinessException(ErrorCode.INVALID_CREDENTIALS, 'Invalid credentials'),
    );

    expect(error).toBeInstanceOf(GraphQLError);
    expect(error.message).toBe('Invalid credentials');
    expect(error.extensions).toEqual({ code: 'INVALID_CREDENTIALS', statusCode: 401 });
  });

  it('should add the exception details beside the code, never over it', () => {
    const error = toGraphQLError(
      new BusinessException(ErrorCode.ROLL_NUMBER_TAKEN, 'Roll number 7 is taken', {
        holderStudentProfileId: 'student-1',
        code: 'NOT_THE_CODE',
      }),
    );

    expect(error.extensions).toEqual({
      holderStudentProfileId: 'student-1',
      code: 'ROLL_NUMBER_TAKEN',
      statusCode: 409,
    });
  });
});

describe('createGraphqlErrorFormatter', () => {
  const path = ['adminLogin'];
  const locations = [{ line: 1, column: 12 }];

  function resolverError(thrown: Error): GraphQLError {
    return new GraphQLError(thrown.message, { path, originalError: thrown });
  }

  it('should pass through errors already shaped by the exception filter', () => {
    const onUnhandled = vi.fn();
    const format = createGraphqlErrorFormatter({ onUnhandled });
    const formatted: GraphQLFormattedError = {
      message: 'Invalid credentials',
      path,
      extensions: { code: 'INVALID_CREDENTIALS', statusCode: 401 },
    };
    const shaped = new GraphQLError('Invalid credentials', {
      extensions: { code: 'INVALID_CREDENTIALS', statusCode: 401 },
    });

    expect(format(formatted, resolverError(shaped))).toBe(formatted);
    expect(onUnhandled).not.toHaveBeenCalled();
  });

  it('should pass through graphql-js request errors untouched', () => {
    const format = createGraphqlErrorFormatter({ onUnhandled: vi.fn() });
    const formatted: GraphQLFormattedError = {
      message: 'Cannot query field "nope" on type "Query".',
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    };

    expect(format(formatted, new GraphQLError(formatted.message))).toBe(formatted);
  });

  it('should recognise GraphQL errors from a second copy of the graphql package', () => {
    // Same shape as graphql-js's class, but not an instance of the one imported here.
    class GraphQLError extends Error {
      readonly path = path;
      constructor(
        message: string,
        readonly originalError?: Error,
      ) {
        super(message);
      }
      get [Symbol.toStringTag]() {
        return 'GraphQLError';
      }
    }
    const onUnhandled = vi.fn();
    const format = createGraphqlErrorFormatter({ onUnhandled });
    const thrown = new ForbiddenException('reseller scope required');
    const requestError: GraphQLFormattedError = {
      message: 'Syntax Error: Unexpected Name "nope".',
      extensions: { code: 'GRAPHQL_PARSE_FAILED' },
    };

    const mapped = format(
      { message: thrown.message, path, extensions: { code: 'INTERNAL_SERVER_ERROR' } },
      new GraphQLError(thrown.message, thrown),
    );
    const passedThrough = format(requestError, new GraphQLError(requestError.message));

    expect(mapped.extensions).toEqual({ code: 'FORBIDDEN', statusCode: 403 });
    expect(passedThrough).toBe(requestError);
    expect(onUnhandled).not.toHaveBeenCalled();
  });

  it('should map an HttpException that bypassed the filter', () => {
    const onUnhandled = vi.fn();
    const format = createGraphqlErrorFormatter({ onUnhandled });
    const thrown = new ForbiddenException('Institute read authorization is required');

    const result = format(
      { message: thrown.message, path, locations, extensions: { code: 'INTERNAL_SERVER_ERROR' } },
      resolverError(thrown),
    );

    expect(result).toEqual({
      message: 'Institute read authorization is required',
      path,
      locations,
      extensions: { code: 'FORBIDDEN', statusCode: 403 },
    });
    expect(onUnhandled).not.toHaveBeenCalled();
  });

  it('should mask and report an unexpected error that bypassed the filter', () => {
    const onUnhandled = vi.fn();
    const format = createGraphqlErrorFormatter({ onUnhandled });
    const thrown = new Error('connect ECONNREFUSED 10.0.0.5:5432');

    const result = format(
      { message: thrown.message, path, extensions: { code: 'INTERNAL_SERVER_ERROR' } },
      resolverError(thrown),
    );

    expect(result).toEqual({
      message: 'Internal server error',
      path,
      extensions: { code: 'INTERNAL_ERROR', statusCode: 500 },
    });
    expect(onUnhandled).toHaveBeenCalledWith(thrown);
  });

  it('should keep the stacktrace only when Apollo attached one', () => {
    const format = createGraphqlErrorFormatter({ onUnhandled: vi.fn() });
    const thrown = new NotFoundException('gone');
    const stacktrace = ['NotFoundException: gone', '    at resolver (file.ts:1:1)'];

    const result = format(
      { message: 'gone', path, extensions: { code: 'INTERNAL_SERVER_ERROR', stacktrace } },
      resolverError(thrown),
    );

    expect(result.extensions).toEqual({ code: 'NOT_FOUND', statusCode: 404, stacktrace });
  });

  it('should carry the details of a BusinessException that bypassed the filter', () => {
    const format = createGraphqlErrorFormatter({ onUnhandled: vi.fn() });
    const thrown = new BusinessException(ErrorCode.ROLL_NUMBER_TAKEN, 'taken', {
      holderStudentProfileId: 'student-1',
    });

    const result = format({ message: 'taken', path }, resolverError(thrown));

    expect(result.extensions).toEqual({
      holderStudentProfileId: 'student-1',
      code: 'ROLL_NUMBER_TAKEN',
      statusCode: 409,
    });
  });
});
