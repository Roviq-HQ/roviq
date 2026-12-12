import { describe, expect, it } from 'vitest';
import {
  normalizePhone,
  parseAllowedEmails,
  parseAllowedPhones,
  RecipientAllowList,
} from '../sandbox-allow-list.ts';

describe('parseAllowedPhones', () => {
  it('should read a comma-separated list, ignoring spaces and empty parts', () => {
    expect(parseAllowedPhones(' +919800000001, +14155550100 ,')).toEqual([
      '+919800000001',
      '+14155550100',
    ]);
  });

  it('should read unset and empty as no number', () => {
    expect(parseAllowedPhones(undefined)).toEqual([]);
    expect(parseAllowedPhones('')).toEqual([]);
  });

  it.each(['9800000001', '+91 98000 00001', '+0123456789', 'team@example.in'])(
    'should refuse %s',
    (value) => {
      expect(parseAllowedPhones(value)).toBeNull();
    },
  );
});

describe('parseAllowedEmails', () => {
  it('should read a comma-separated list in lower case', () => {
    expect(parseAllowedEmails('Team@Example.in, qa@example.in')).toEqual([
      'team@example.in',
      'qa@example.in',
    ]);
  });

  it('should refuse a value that is not an e-mail address', () => {
    expect(parseAllowedEmails('team@example.in, +919800000001')).toBeNull();
  });
});

describe('RecipientAllowList', () => {
  const list = new RecipientAllowList(['+919800000001'], ['team@example.in']);

  it('should match a number however it is spaced', () => {
    expect(list.allowsPhone('+91 98000-00001')).toBe(true);
    expect(list.allowsPhone('+919800000002')).toBe(false);
    expect(normalizePhone('+91 (98000) 00001')).toBe('+919800000001');
  });

  it('should match an e-mail address in any case', () => {
    expect(list.allowsEmail(' TEAM@example.IN ')).toBe(true);
    expect(list.allowsEmail('other@example.in')).toBe(false);
  });

  it('should refuse a setting the env validation refuses', () => {
    expect(() => RecipientAllowList.fromSettings('9800000001', undefined)).toThrow(
      /SANDBOX_ALLOWED_PHONES/,
    );
    expect(() => RecipientAllowList.fromSettings(undefined, 'not-an-address')).toThrow(
      /SANDBOX_ALLOWED_EMAILS/,
    );
  });
});
