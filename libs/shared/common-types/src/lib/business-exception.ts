import { ERROR_STATUS, type ErrorCode } from './error-codes.ts';

/**
 * A refusal the caller can act on: a machine-readable code, its HTTP status and the ids that
 * explain it. The message is English, for logs and developers; clients translate the code.
 *
 * A plain `Error`, so that every client can import this library. The server turns it into a
 * GraphQL error or an HTTP answer at its edge (`graphql-error.mapper.ts` in the api-gateway).
 */
export class BusinessException extends Error {
  override readonly name = 'BusinessException';
  readonly code: ErrorCode;
  readonly statusCode: number;
  /** Ids the client needs to explain the refusal; sent as GraphQL error extensions beside `code`. */
  readonly details: Readonly<Record<string, string>>;

  constructor(code: ErrorCode, message: string, details: Readonly<Record<string, string>> = {}) {
    super(message);
    this.code = code;
    this.statusCode = ERROR_STATUS[code];
    this.details = details;
  }
}
