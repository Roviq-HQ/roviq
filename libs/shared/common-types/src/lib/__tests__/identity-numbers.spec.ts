import { describe, expect, it } from 'vitest';
import { USER_IDENTIFIER_TYPE_VALUES } from '../enums/index.ts';
import {
  holdsSensitiveNumber,
  identifierDisplayValue,
  isSensitiveIdentifierType,
  isValidVerhoeff,
  maskIdentifier,
  normalizeIdentifier,
  validateIdentifier,
} from '../identity-numbers.ts';

/** The made-up sample of ROV-272; it belongs to nobody and its check digit is right. */
const AADHAAR = '234123412346';
const PAN = 'ABCDE1234F';

function replaceAt(text: string, index: number, value: string): string {
  return text.slice(0, index) + value + text.slice(index + 1);
}

describe('isValidVerhoeff', () => {
  // 2363 is the published example of the scheme: 236 with check digit 3.
  it.each(['2363', AADHAAR])('should accept %s', (digits) => {
    expect(isValidVerhoeff(digits)).toBe(true);
  });

  it('should accept exactly one check digit for every body', () => {
    for (const body of ['0', '236', '23412341234', '99999999999']) {
      const accepted = [...'0123456789'].filter((digit) => isValidVerhoeff(body + digit));
      expect(accepted).toHaveLength(1);
    }
  });

  it('should refuse every number with one digit changed', () => {
    for (let index = 0; index < AADHAAR.length; index++) {
      for (const digit of '0123456789') {
        if (digit === AADHAAR[index]) continue;
        expect(isValidVerhoeff(replaceAt(AADHAAR, index, digit))).toBe(false);
      }
    }
  });

  it('should refuse every number with two different neighbours swapped', () => {
    for (let index = 0; index < AADHAAR.length - 1; index++) {
      const [left, right] = [AADHAAR.charAt(index), AADHAAR.charAt(index + 1)];
      if (left === right) continue;
      const swapped = replaceAt(replaceAt(AADHAAR, index, right), index + 1, left);
      expect(isValidVerhoeff(swapped)).toBe(false);
    }
  });

  it.each(['', '0', '23a3', '2363 ', '२३६३'])('should refuse %j', (digits) => {
    expect(isValidVerhoeff(digits)).toBe(false);
  });
});

describe('isSensitiveIdentifierType', () => {
  it('should hold for Aadhaar and PAN only', () => {
    expect(USER_IDENTIFIER_TYPE_VALUES.filter(isSensitiveIdentifierType)).toEqual([
      'AADHAAR',
      'PAN',
    ]);
  });
});

describe('normalizeIdentifier', () => {
  it.each([
    ['AADHAAR', ' 2341 2341-2346\n', AADHAAR],
    ['APAAR', '1234-5678 9012', '123456789012'],
    ['PAN', ' abcde1234f ', PAN],
    ['PEN', '  ab-12 34 ', 'ab-12 34'],
  ] as const)('should bring %s %j to %j', (type, raw, expected) => {
    expect(normalizeIdentifier(type, raw)).toBe(expected);
  });
});

describe('validateIdentifier', () => {
  it.each([
    ['AADHAAR', AADHAAR, 'ok'],
    ['AADHAAR', '234123412345', 'checksum'],
    ['AADHAAR', '23412341234', 'format'],
    ['AADHAAR', '2341234123460', 'format'],
    // Its check digit is right: the first digit alone refuses it.
    ['AADHAAR', '000000000000', 'format'],
    ['AADHAAR', '2341 2341 2346', 'format'],
    ['AADHAAR', '२३४१२३४१२३४६', 'format'],
    ['PAN', PAN, 'ok'],
    ['PAN', 'abcde1234f', 'format'],
    ['PAN', 'ABCD51234F', 'format'],
    ['PAN', `${PAN}\n`, 'format'],
    ['APAAR', '123456789012', 'ok'],
    ['APAAR', '12345678901', 'format'],
    ['PEN', 'A', 'ok'],
    ['PEN', 'x'.repeat(50), 'ok'],
    ['PEN', 'x'.repeat(51), 'format'],
    ['PEN', '', 'format'],
    ['PEN', 'A\u0000B', 'format'],
    ['PEN', 'A​B', 'format'],
    ['PEN', 'A\nB', 'format'],
    ['PEN', 'A B', 'format'],
  ] as const)('should answer for %s %j: %s', (type, value, expected) => {
    expect(validateIdentifier(type, value)).toBe(expected);
  });
});

describe('maskIdentifier', () => {
  it('should show the last four digits of an Aadhaar number', () => {
    expect(maskIdentifier('AADHAAR', AADHAAR)).toBe('XXXX-XXXX-2346');
  });

  it('should show the last four characters of a PAN', () => {
    expect(maskIdentifier('PAN', PAN)).toBe('XXXXXX234F');
  });

  it.each([
    ['AADHAAR', '2346'],
    ['AADHAAR', '234123412345'],
    ['PAN', '234F'],
  ] as const)('should refuse an invalid %s', (type, value) => {
    expect(() => maskIdentifier(type, value)).toThrow(`Only a valid ${type} number is masked`);
  });

  it('should keep the number out of the error', () => {
    expect(() => maskIdentifier('AADHAAR', '234123412345')).not.toThrow(/2345/);
  });
});

describe('identifierDisplayValue', () => {
  it('should reduce Aadhaar to its last four digits whatever the stored mask format', () => {
    expect(identifierDisplayValue('AADHAAR', 'XXXX XXXX 4321', null)).toBe('XXXX-XXXX-4321');
    expect(identifierDisplayValue('AADHAAR', '********4321', null)).toBe('XXXX-XXXX-4321');
    expect(identifierDisplayValue('AADHAAR', 'XXXX-XXXX-4321', null)).toBe('XXXX-XXXX-4321');
  });

  it('should hide Aadhaar when the stored mask has fewer than four digits', () => {
    expect(identifierDisplayValue('AADHAAR', 'XXXX', null)).toBeNull();
    expect(identifierDisplayValue('AADHAAR', null, null)).toBeNull();
  });

  it('should never return a plain value for an encrypted type', () => {
    expect(identifierDisplayValue('AADHAAR', null, AADHAAR)).toBeNull();
    expect(identifierDisplayValue('PAN', 'XXXXXX234F', PAN)).toBe('XXXXXX234F');
    expect(identifierDisplayValue('PAN', null, PAN)).toBeNull();
  });

  it('should show the plain value of a non-sensitive identifier', () => {
    expect(identifierDisplayValue('APAAR', null, '123456789012')).toBe('123456789012');
  });
});

describe('holdsSensitiveNumber', () => {
  it.each([
    '234123412346',
    '2341 2341 2346',
    '2341-2341-2346',
    '2341.2341.2346',
    'Aadhaar: 2341 2341 2346 (father)',
    '2341  2341  2346',
    '2341 - 2341 - 2346',
    '2341 | 2341 + 2346',
    '2 3 4 1 2 3 4 1 2 3 4 6',
    'ABCDE - 1234 - F',
    // Gujarati and Malayalam digits.
    '\u0ae8\u0ae9\u0aea\u0ae7 \u0ae8\u0ae9\u0aea\u0ae7 \u0ae8\u0ae9\u0aea\u0aec',
    '\u0d68\u0d69\u0d6a\u0d67 \u0d68\u0d69\u0d6a\u0d67 \u0d68\u0d69\u0d6a\u0d6c',
    '1 234123412346',
    '\u0968\u0969\u096a\u0967 \u0968\u0969\u096a\u0967 \u0968\u0969\u096a\u096c',
    '\uff12\uff13\uff14\uff1123412346',
    'ABCDE1234F',
    'abcde 1234 f',
    'PAN-ABCDE1234F',
  ])('should find one in %j', (text) => {
    expect(holdsSensitiveNumber(text)).toBe(true);
  });

  it.each([
    '',
    'CBSE, New Delhi',
    '234123412345',
    '123412341234',
    '2341234123461',
    '9234123412346',
    'A119/03001/0057',
    'XABCDE1234F',
    'ABC1234567',
    'RTO DL 1234 B',
  ])('should find none in %j', (text) => {
    expect(holdsSensitiveNumber(text)).toBe(false);
  });
});

describe('a sensitive number given as another type', () => {
  it('should be refused as a type that is stored readable, except APAAR', () => {
    expect(validateIdentifier('PEN', '234123412346')).toBe('sensitive');
    expect(validateIdentifier('VOTER_ID', 'ABCDE1234F')).toBe('sensitive');
    expect(validateIdentifier('APAAR', '234123412346')).toBe('ok');
    expect(validateIdentifier('PEN', '234123412345')).toBe('ok');
  });

  it('should read a PAN typed with spaces', () => {
    expect(normalizeIdentifier('PAN', ' abcde 1234 f ')).toBe('ABCDE1234F');
  });
});
