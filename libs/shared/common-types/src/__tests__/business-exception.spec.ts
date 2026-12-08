import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { BusinessException } from '../lib/business-exception.ts';
import { ErrorCode } from '../lib/error-codes.ts';

describe('BusinessException', () => {
  // It extends the class file alone so that the web app can bundle this library. NestJS's
  // filters test against the class its main entry exports: both must be one class.
  it('should be an HttpException as the main entry of @nestjs/common exports it', () => {
    const error = new BusinessException(ErrorCode.NOT_FOUND, 'Record not found', { id: 'x' });

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(404);
    expect(error.getResponse()).toEqual({
      statusCode: 404,
      error: 'NOT_FOUND',
      message: 'Record not found',
    });
    expect(error.details).toEqual({ id: 'x' });
  });
});
