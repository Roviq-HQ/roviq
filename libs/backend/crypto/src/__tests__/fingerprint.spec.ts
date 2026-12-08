import { createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { IdentityCryptoService } from '../encrypted-field.ts';

const KEY = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const SCOPE = 'institute:0190a0b0-0000-7000-8000-000000000001';
const OTHER_SCOPE = 'institute:0190a0b0-0000-7000-8000-000000000002';
/** A made-up twelve-digit number; it belongs to nobody. */
const NUMBER = '234567890124';

function createService(key: string | null = KEY): IdentityCryptoService {
  const config = {
    getOrThrow: (name: string) => {
      if (name !== 'IDENTITY_ENCRYPTION_KEY') throw new Error(`Unexpected key: ${name}`);
      if (key === null) throw new Error(`Configuration key "${name}" does not exist`);
      return key;
    },
    get: (name: string) => (name === 'NODE_ENV' ? process.env.NODE_ENV : undefined),
  } as ConfigService;
  return new IdentityCryptoService(config);
}

/** The parts as the service encodes them: each with its byte length in front. */
function encoded(parts: string[]): Buffer {
  return Buffer.concat(
    parts.flatMap((part) => {
      const bytes = Buffer.from(part, 'utf8');
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      return [length, bytes];
    }),
  );
}

describe('IdentityCryptoService.fingerprint', () => {
  const service = createService();

  it('should give 64 lowercase hex characters, the same for the same input', () => {
    const first = service.fingerprint(SCOPE, 'AADHAAR', NUMBER);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(service.fingerprint(SCOPE, 'AADHAAR', NUMBER)).toBe(first);
    // A second instance with the same key, as after a restart, finds the stored value again.
    expect(createService().fingerprint(SCOPE, 'AADHAAR', NUMBER)).toBe(first);
  });

  // Stored fingerprints are compared with new ones for as long as the data lives: a change to
  // the derivation, the encoding or the output breaks every duplicate check and must fail here.
  it('should keep its value for a fixed key and input', () => {
    expect(service.fingerprint(SCOPE, 'AADHAAR', NUMBER)).toBe(
      '3116d0560a5c78cc3f34f15aed9d15cc7529a554ab876c0419df6af68a48063f',
    );
  });

  it('should be HMAC-SHA-256 under a key derived with HKDF, over the length-prefixed parts', () => {
    const derived = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(KEY, 'hex'),
        Buffer.alloc(0),
        'roviq:identifier-fingerprint:v1',
        32,
      ),
    );
    const expected = createHmac('sha256', derived)
      .update(encoded([SCOPE, 'AADHAAR', NUMBER]))
      .digest('hex');
    expect(service.fingerprint(SCOPE, 'AADHAAR', NUMBER)).toBe(expected);
  });

  it('should not be keyed with the encryption key itself', () => {
    const underEncryptionKey = createHmac('sha256', Buffer.from(KEY, 'hex'))
      .update(encoded([SCOPE, 'AADHAAR', NUMBER]))
      .digest('hex');
    expect(service.fingerprint(SCOPE, 'AADHAAR', NUMBER)).not.toBe(underEncryptionKey);
  });

  it('should not be a plain hash anyone can compute from the number', () => {
    const fingerprint = service.fingerprint(SCOPE, 'AADHAAR', NUMBER);
    const guesses = [
      NUMBER,
      `AADHAAR:${NUMBER}`,
      `${SCOPE}:AADHAAR:${NUMBER}`,
      encoded([SCOPE, 'AADHAAR', NUMBER]),
    ].map((input) => createHash('sha256').update(input).digest('hex'));
    expect(guesses).not.toContain(fingerprint);
  });

  it('should differ under another key', () => {
    const other = createService(randomBytes(32).toString('hex'));
    expect(other.fingerprint(SCOPE, 'AADHAAR', NUMBER)).not.toBe(
      service.fingerprint(SCOPE, 'AADHAAR', NUMBER),
    );
  });

  it('should differ by scope, by type and by value', () => {
    const base = service.fingerprint(SCOPE, 'AADHAAR', NUMBER);
    expect(service.fingerprint(OTHER_SCOPE, 'AADHAAR', NUMBER)).not.toBe(base);
    expect(service.fingerprint(SCOPE, 'PAN', NUMBER)).not.toBe(base);
    expect(service.fingerprint(SCOPE, 'AADHAAR', '234567890125')).not.toBe(base);
  });

  it('should not normalise: case and white space make another fingerprint', () => {
    const base = service.fingerprint(SCOPE, 'PAN', 'ABCDE1234F');
    expect(service.fingerprint(SCOPE, 'PAN', 'abcde1234f')).not.toBe(base);
    expect(service.fingerprint(SCOPE, 'PAN', ' ABCDE1234F')).not.toBe(base);
    expect(service.fingerprint(SCOPE, 'pan', 'ABCDE1234F')).not.toBe(base);
  });

  // The same characters split differently between the parts must never collide, whatever
  // separator a caller's scope or type happens to contain.
  it.each([
    [
      ['ab', 'c', 'd'],
      ['a', 'bc', 'd'],
    ],
    [
      ['a', 'bc', 'd'],
      ['a', 'b', 'cd'],
    ],
    [
      ['a:b', 'c', 'd'],
      ['a', 'b:c', 'd'],
    ],
    [
      ['a', 'b:c', 'd'],
      ['a', 'b', 'c:d'],
    ],
    [
      ['a\u0000b', 'c', 'd'],
      ['a', '\u0000bc', 'd'],
    ],
    [
      ['a', 'b', '1'],
      ['a', 'b', '\u0000\u0000\u0000\u00011'],
    ],
  ] as [[string, string, string], [string, string, string]][])(
    'should tell %j from %j',
    (one, other) => {
      expect(service.fingerprint(...one)).not.toBe(service.fingerprint(...other));
    },
  );

  it('should count bytes, not characters, so text outside ASCII stays unambiguous', () => {
    expect(service.fingerprint('संस्थान', 'क', 'ख')).not.toBe(
      service.fingerprint('संस्थान', 'कख', 'ख'),
    );
    expect(service.fingerprint('संस्थान', 'क', 'ख')).toBe(service.fingerprint('संस्थान', 'क', 'ख'));
  });

  it.each([
    ['scope', ['', 'AADHAAR', NUMBER]],
    ['type', [SCOPE, '', NUMBER]],
    ['value', [SCOPE, 'AADHAAR', '']],
  ] as [string, [string, string, string]][])('should refuse an empty %s', (name, parts) => {
    expect(() => service.fingerprint(...parts)).toThrow(`the ${name} is empty`);
  });

  it('should leave encryption as it was: the same service still opens what it sealed', () => {
    const binding = { tenantId: 'tenant', userId: 'user', type: 'AADHAAR', keyVersion: 1 };
    const sealed = service.encrypt(NUMBER, binding);
    service.fingerprint(SCOPE, 'AADHAAR', NUMBER);
    expect(service.decrypt(sealed, binding)).toBe(NUMBER);
    expect(sealed.toString('hex')).not.toContain(service.fingerprint(SCOPE, 'AADHAAR', NUMBER));
  });
});

describe('IdentityCryptoService key handling', () => {
  it('should refuse to start without the key', () => {
    expect(() => createService(null)).toThrow(/IDENTITY_ENCRYPTION_KEY/);
  });

  it.each([
    ['empty', ''],
    ['too short', 'abcd'],
    ['not hex', 'z'.repeat(64)],
  ])('should refuse a key that is %s', (_label, key) => {
    const config = new ConfigService({ IDENTITY_ENCRYPTION_KEY: key });
    expect(() => new IdentityCryptoService(config)).toThrow('64-character hex string');
  });

  it.each(['production', 'staging', ''])(
    'should refuse the all-zero development key when NODE_ENV is %j',
    (nodeEnv) => {
      vi.stubEnv('NODE_ENV', nodeEnv);
      expect(() => createService('0'.repeat(64))).toThrow(
        'the all-zero development key is refused',
      );
      vi.unstubAllEnvs();
    },
  );

  it.each(['development', 'test'])('should accept it when NODE_ENV is %s', (nodeEnv) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    expect(() => createService('0'.repeat(64))).not.toThrow();
    vi.unstubAllEnvs();
  });
});
