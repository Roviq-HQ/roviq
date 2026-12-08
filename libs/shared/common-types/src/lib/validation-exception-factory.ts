import type { ValidationError } from '@nestjs/common';
import { BusinessException } from './business-exception.ts';
import { ErrorCode } from './error-codes.ts';

function collectMessages(errors: ValidationError[]): string[] {
  return errors.flatMap((error) => [
    ...Object.values(error.constraints ?? {}),
    ...collectMessages(error.children ?? []),
  ]);
}

/** `ValidationPipe.exceptionFactory` shared by main.ts and the integration harness. */
export function validationExceptionFactory(errors: ValidationError[]): BusinessException {
  return new BusinessException(ErrorCode.VALIDATION_FAILED, collectMessages(errors).join('; '));
}
