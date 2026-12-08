import { createCipheriv, randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import {
  type IdentityBinding,
  IdentityCryptoService,
  MessagingTokenCipher,
} from '../encrypted-field.ts';

const TEST_KEY = randomBytes(32).toString('hex');

const BINDING: IdentityBinding = {
  tenantId: '018f0000-0000-7000-8000-000000000001',
  userId: '018f0000-0000-7000-8000-000000000002',
  type: 'AADHAAR',
  keyVersion: 1,
};

function createService(key = TEST_KEY): IdentityCryptoService {
  const config = {
    getOrThrow: (k: string) => {
      if (k === 'IDENTITY_ENCRYPTION_KEY') return key;
      throw new Error(`Unexpected key: ${k}`);
    },
    get: (name: string) => (name === 'NODE_ENV' ? process.env.NODE_ENV : undefined),
  } as ConfigService;
  return new IdentityCryptoService(config);
}

describe('IdentityCryptoService', () => {
  it('roundtrip: encrypt → decrypt returns original plaintext', () => {
    const service = createService();
    const plaintext = '123456789012';
    const encrypted = service.encrypt(plaintext, BINDING);
    const decrypted = service.decrypt(encrypted, BINDING);
    expect(decrypted).toBe(plaintext);
  });

  it('produces different ciphertext for same input (random IV)', () => {
    const service = createService();
    const plaintext = '123456789012';
    const a = service.encrypt(plaintext, BINDING);
    const b = service.encrypt(plaintext, BINDING);
    expect(a.equals(b)).toBe(false);
  });

  it('output is Buffer with IV (12) + authTag (16) + ciphertext', () => {
    const service = createService();
    const encrypted = service.encrypt('test', BINDING);
    // Minimum size: 12 + 16 + 1 byte of ciphertext = 29
    expect(Buffer.isBuffer(encrypted)).toBe(true);
    expect(encrypted.length).toBeGreaterThanOrEqual(29);
  });

  it('handles empty string', () => {
    const service = createService();
    const encrypted = service.encrypt('', BINDING);
    const decrypted = service.decrypt(encrypted, BINDING);
    expect(decrypted).toBe('');
  });

  it('handles Unicode (Hindi Aadhaar holder name)', () => {
    const service = createService();
    const plaintext = 'राज कुमार शर्मा';
    const encrypted = service.encrypt(plaintext, BINDING);
    const decrypted = service.decrypt(encrypted, BINDING);
    expect(decrypted).toBe(plaintext);
  });

  it('throws on tampered ciphertext', () => {
    const service = createService();
    const encrypted = service.encrypt('sensitive', BINDING);
    // Flip a byte in the ciphertext portion
    encrypted[encrypted.length - 1] ^= 0xff;
    expect(() => service.decrypt(encrypted, BINDING)).toThrow();
  });

  it('refuses a value whose authentication tag was cut short', () => {
    const service = createService();
    const sealed = service.encrypt('', BINDING);
    // IV and the first 4 bytes of the 16-byte tag: a shorter tag is far easier to guess.
    const shortened = sealed.subarray(0, 12 + 4);
    expect(() => service.decrypt(shortened, BINDING)).toThrow();
  });

  it('opens a PAN with the binding of a PAN', () => {
    const service = createService();
    const pan: IdentityBinding = { ...BINDING, type: 'PAN' };
    const sealed = service.encrypt('ABCDE1234F', pan);
    expect(service.decrypt(sealed, { ...pan })).toBe('ABCDE1234F');
    expect(() => service.decrypt(sealed, BINDING)).toThrow(/unable to authenticate data/);
  });

  it.each<[string, IdentityBinding]>([
    ['institute', { ...BINDING, tenantId: '018f0000-0000-7000-8000-000000000009' }],
    ['person', { ...BINDING, userId: '018f0000-0000-7000-8000-000000000009' }],
    ['type', { ...BINDING, type: 'PAN' }],
    [
      'institute and person exchanged',
      { ...BINDING, tenantId: BINDING.userId, userId: BINDING.tenantId },
    ],
  ])('opens with its own binding and not with another %s', (_name, other) => {
    const service = createService();
    const sealed = service.encrypt('123456789012', BINDING);
    expect(service.decrypt(sealed, { ...BINDING })).toBe('123456789012');
    expect(() => service.decrypt(sealed, other)).toThrow(/unable to authenticate data/);
  });

  it.each([0, 2, -1, 1.5, Number.NaN])(
    'refuses key version %d, to seal and to open',
    (keyVersion) => {
      const service = createService();
      const sealed = service.encrypt('123456789012', BINDING);
      const unknown = { ...BINDING, keyVersion };
      expect(() => service.encrypt('123456789012', unknown)).toThrow(
        /Unknown identity key version/,
      );
      expect(() => service.decrypt(sealed, unknown)).toThrow(/Unknown identity key version/);
    },
  );

  it('binds the key version into the value itself', () => {
    const service = createService();
    const { tenantId, userId, type } = BINDING;
    const lengthPrefixed = (parts: string[]) =>
      Buffer.concat(
        parts.map((part) => {
          const length = Buffer.alloc(4);
          length.writeUInt32BE(Buffer.byteLength(part));
          return Buffer.concat([length, Buffer.from(part)]);
        }),
      );
    const sealedFor = (version: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', Buffer.from(TEST_KEY, 'hex'), iv);
      cipher.setAAD(lengthPrefixed([tenantId, userId, type, version]));
      const body = Buffer.concat([cipher.update('123456789012', 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    };
    expect(service.decrypt(sealedFor('1'), BINDING)).toBe('123456789012');
    expect(() => service.decrypt(sealedFor('2'), BINDING)).toThrow(/unable to authenticate data/);
  });

  it.each(['tenantId', 'userId', 'type'] as const)('refuses an empty %s', (part) => {
    const service = createService();
    expect(() => service.encrypt('123456789012', { ...BINDING, [part]: '' })).toThrow(
      `the ${part} is empty`,
    );
  });

  it('throws on wrong key length', () => {
    expect(() => createService('tooshort')).toThrow('64-character hex string');
  });
});

describe('MessagingTokenCipher', () => {
  it('returns the token it was given, and stores no part of it in clear', () => {
    const cipher = new MessagingTokenCipher(TEST_KEY);
    const sealed = cipher.encrypt('token-with-ünicode');
    expect(sealed.toString('utf8')).not.toContain('token-with');
    expect(cipher.decrypt(sealed)).toBe('token-with-ünicode');
  });

  it('opens a stored token: the IV, the tag and the text, with nothing bound to it', () => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(TEST_KEY, 'hex'), iv);
    const body = Buffer.concat([cipher.update('stored-token', 'utf8'), cipher.final()]);
    const stored = Buffer.concat([iv, cipher.getAuthTag(), body]);
    expect(new MessagingTokenCipher(TEST_KEY).decrypt(stored)).toBe('stored-token');
  });

  it('cannot open what another key sealed', () => {
    const identity = createService(randomBytes(32).toString('hex'));
    const cipher = new MessagingTokenCipher(TEST_KEY);
    expect(() => cipher.decrypt(identity.encrypt('secret', BINDING))).toThrow();
    // Nor an identity number sealed with the same key: it is bound to a row.
    expect(() => cipher.decrypt(createService().encrypt('secret', BINDING))).toThrow();
  });

  it('refuses a key that is not 64 hex characters', () => {
    expect(() => new MessagingTokenCipher('z'.repeat(64))).toThrow(
      /MESSAGING_ENCRYPTION_KEY must be a 64-character hex string/,
    );
  });
});
