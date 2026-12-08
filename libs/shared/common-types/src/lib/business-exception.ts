// The class file alone, not the package's main entry: the web app imports this library too, and
// the main entry loads modules that cannot be bundled for a browser.
import { HttpException } from '@nestjs/common/exceptions/http.exception';
import { ERROR_STATUS, type ErrorCode } from './error-codes.ts';

/**
 * Typed business exception for institute-service mutations.
 *
 * Produces a consistent JSON response:
 * ```json
 * { "statusCode": 409, "error": "INSTITUTE_CODE_DUPLICATE", "message": "..." }
 * ```
 *
 * The `message` is i18n-translated at the controller/resolver layer.
 * The `error` code is machine-readable and language-independent.
 */
export class BusinessException extends HttpException {
  readonly code: ErrorCode;
  /** Ids the client needs to explain the refusal; sent as GraphQL error extensions beside `code`. */
  readonly details: Readonly<Record<string, string>>;

  constructor(code: ErrorCode, message: string, details: Readonly<Record<string, string>> = {}) {
    const status = ERROR_STATUS[code];
    super({ statusCode: status, error: code, message }, status);
    this.code = code;
    this.details = details;
  }
}
