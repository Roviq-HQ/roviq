import { describe, expect, it } from 'vitest';
import { DEVICE_NAME_MAX_LENGTH, deviceNameFrom, extractMeta } from '../gql-context.ts';

describe('deviceNameFrom', () => {
  it('should keep a plain device name', () => {
    expect(deviceNameFrom('Pixel 7, Android 14, app 1.2.0')).toBe('Pixel 7, Android 14, app 1.2.0');
  });

  it('should trim the name and remove control characters', () => {
    expect(deviceNameFrom('  Pixel\u0000 7\r\n\t ')).toBe('Pixel 7');
  });

  it('should cut a long name at the limit', () => {
    expect(deviceNameFrom('a'.repeat(DEVICE_NAME_MAX_LENGTH + 30))).toBe(
      'a'.repeat(DEVICE_NAME_MAX_LENGTH),
    );
  });

  it.each([
    ['a missing header', undefined],
    ['an empty header', ''],
    ['a header of spaces and control characters', ' \u0007 '],
    ['a repeated header', ['Pixel 7', 'Pixel 8']],
  ])('should give nothing for %s', (_name, header) => {
    expect(deviceNameFrom(header)).toBeUndefined();
  });
});

describe('extractMeta', () => {
  it('should read the address, the user agent and the device name of a request', () => {
    const meta = extractMeta({
      req: {
        correlationId: 'c-1',
        ip: '203.0.113.9',
        headers: { 'user-agent': 'okhttp/4.12.0', 'x-roviq-device': 'Pixel 7' },
      },
    });
    expect(meta).toEqual({ ip: '203.0.113.9', userAgent: 'okhttp/4.12.0', deviceInfo: 'Pixel 7' });
  });
});
