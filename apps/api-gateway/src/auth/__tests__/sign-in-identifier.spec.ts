import { describe, expect, it } from 'vitest';
import { parseSignInIdentifier } from '../sign-in-identifier.ts';

describe('parseSignInIdentifier', () => {
  it.each([
    '9876543210',
    '98765 43210',
    '+91-9876543210',
    '+91 (98765) 43210',
    '09876543210',
    '919876543210',
    '  9876543210 ',
  ])('should read %j as one mobile number with one key', (typed) => {
    expect(parseSignInIdentifier(typed)).toEqual({
      key: '+919876543210',
      phone: { countryCode: '+91', number: '9876543210' },
      mayBeEmail: false,
    });
  });

  it.each(['1234567890', '987654321', '98765432101', '+1 9876543210', '9876543210x'])(
    'should not read %j as a mobile number',
    (typed) => {
      expect(parseSignInIdentifier(typed).phone).toBeNull();
    },
  );

  it('should lower-case a Roviq ID for its key', () => {
    expect(parseSignInIdentifier('Anita.Sharma')).toEqual({
      key: 'anita.sharma',
      phone: null,
      mayBeEmail: false,
    });
  });

  it('should mark a text with an @ as a possible email', () => {
    expect(parseSignInIdentifier(' Anita@Example.com ')).toEqual({
      key: 'anita@example.com',
      phone: null,
      mayBeEmail: true,
    });
  });
});
