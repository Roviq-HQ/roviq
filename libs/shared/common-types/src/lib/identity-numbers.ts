import type { UserIdentifierType } from './enums/index.ts';

/** Identifier types stored encrypted: only a mask leaves the server. */
export const SENSITIVE_IDENTIFIER_TYPES = [
  'AADHAAR',
  'PAN',
] as const satisfies UserIdentifierType[];

export type SensitiveIdentifierType = (typeof SENSITIVE_IDENTIFIER_TYPES)[number];

export function isSensitiveIdentifierType(
  type: UserIdentifierType,
): type is SensitiveIdentifierType {
  return SENSITIVE_IDENTIFIER_TYPES.some((sensitive) => sensitive === type);
}

/** Products of the dihedral group of order 10, which the Verhoeff scheme is built on. */
const VERHOEFF_PRODUCT = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
] as const;

/** How a digit is permuted, by its position from the right (the check digit is 0), modulo 8. */
const VERHOEFF_PERMUTATION = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
] as const;

/** Whether the last digit is the Verhoeff check digit of the others. */
export function isValidVerhoeff(digits: string): boolean {
  if (!/^[0-9]{2,}$/.test(digits)) return false;
  let check = 0;
  for (const [position, digit] of [...digits].reverse().entries()) {
    const permuted = VERHOEFF_PERMUTATION[position % 8][Number(digit)];
    check = VERHOEFF_PRODUCT[check][permuted];
  }
  return check === 0;
}

const AADHAAR = /^[2-9][0-9]{11}$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const APAAR = /^[0-9]{12}$/;
/** No control, invisible, unassigned or line-break character. */
const PRINTABLE = /^[^\p{C}\p{Zl}\p{Zp}]{1,50}$/u;

/** The form a number is validated, compared and stored in. */
export function normalizeIdentifier(type: UserIdentifierType, raw: string): string {
  const value = raw.trim();
  switch (type) {
    case 'AADHAAR':
    case 'APAAR':
      return value.replace(/[\s-]/g, '');
    case 'PAN':
      return value.replace(/\s/g, '').toUpperCase();
    default:
      return value;
  }
}

/** Twelve digits with a few separators between two of them; the lookahead finds overlaps. */
const AADHAAR_IN_TEXT = /(?<![0-9])(?=([2-9](?:[\s\p{P}\p{S}]{0,5}[0-9]){11})(?![0-9]))/gu;
const PAN_IN_TEXT =
  /(?<![A-Z0-9])[A-Z]{5}[\s\p{P}\p{S}]{0,5}[0-9]{4}[\s\p{P}\p{S}]{0,5}[A-Z](?![A-Z0-9])/u;
/** Digits of the Indian scripts, Devanagari to Malayalam: each block has them at the same place. */
const INDIC_DIGIT =
  /[\u0966-\u096f\u09e6-\u09ef\u0a66-\u0a6f\u0ae6-\u0aef\u0b66-\u0b6f\u0be6-\u0bef\u0c66-\u0c6f\u0ce6-\u0cef\u0d66-\u0d6f]/g;

/** Whether a text holds an Aadhaar or PAN number, which are only ever stored encrypted. */
export function holdsSensitiveNumber(text: string): boolean {
  const plain = text
    .normalize('NFKC')
    .replace(INDIC_DIGIT, (digit) => String((digit.charCodeAt(0) - 0x66) % 0x80))
    .toUpperCase();
  if (PAN_IN_TEXT.test(plain)) return true;
  return [...plain.matchAll(AADHAAR_IN_TEXT)].some(([, found]) =>
    isValidVerhoeff(found.replace(/[^0-9]/g, '')),
  );
}

/**
 * Whether a normalised number can be stored. `checksum` is a right format with a typing mistake;
 * `sensitive` is an Aadhaar or PAN number given as a type that is stored readable. APAAR has
 * Aadhaar's length, so one in ten real ones looks like an Aadhaar: the server compares it instead.
 */
export function validateIdentifier(
  type: UserIdentifierType,
  normalized: string,
): 'ok' | 'format' | 'checksum' | 'sensitive' {
  switch (type) {
    case 'AADHAAR':
      if (!AADHAAR.test(normalized)) return 'format';
      return isValidVerhoeff(normalized) ? 'ok' : 'checksum';
    case 'PAN':
      return PAN.test(normalized) ? 'ok' : 'format';
    case 'APAAR':
      return APAAR.test(normalized) ? 'ok' : 'format';
    default:
      if (!PRINTABLE.test(normalized)) return 'format';
      return holdsSensitiveNumber(normalized) ? 'sensitive' : 'ok';
  }
}

const aadhaarMask = (lastFour: string) => `XXXX-XXXX-${lastFour}`;

/**
 * The only form of a sensitive number that is stored readable or shown. Takes a valid number and
 * throws on any other: the mask of a shorter one would show most of it.
 */
export function maskIdentifier(type: SensitiveIdentifierType, normalized: string): string {
  if (validateIdentifier(type, normalized) !== 'ok') {
    throw new Error(`Only a valid ${type} number is masked`);
  }
  const lastFour = normalized.slice(-4);
  return type === 'AADHAAR' ? aadhaarMask(lastFour) : `XXXXXX${lastFour}`;
}

/** What is shown for a stored row. Aadhaar is its last four digits, whatever mask was stored. */
export function identifierDisplayValue(
  type: UserIdentifierType,
  valueMasked: string | null,
  valuePlain: string | null,
): string | null {
  if (!isSensitiveIdentifierType(type)) return valuePlain ?? valueMasked;
  if (!valueMasked) return null;
  if (type !== 'AADHAAR') return valueMasked;
  const lastFour = valueMasked.replace(/\D/g, '').slice(-4);
  return lastFour.length === 4 ? aadhaarMask(lastFour) : null;
}
