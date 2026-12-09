import { describe, expect, it } from 'vitest';
import { BusinessException } from '../lib/business-exception.ts';
import { ErrorCode } from '../lib/error-codes.ts';

describe('BusinessException', () => {
  it('should carry its code, the status of that code, the message and the details', () => {
    const error = new BusinessException(ErrorCode.NOT_FOUND, 'Record not found', { id: 'x' });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('BusinessException');
    expect(error.code).toBe('NOT_FOUND');
    expect(error.statusCode).toBe(404);
    expect(error.message).toBe('Record not found');
    expect(error.details).toEqual({ id: 'x' });
  });

  it('should have no details when none are given', () => {
    expect(new BusinessException(ErrorCode.FORBIDDEN, 'No').details).toEqual({});
  });
});
