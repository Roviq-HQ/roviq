import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
/**
 * Names the fingerprint key among the keys derived from `IDENTITY_ENCRYPTION_KEY`. Changing it
 * changes every fingerprint, so stored ones stop matching: a new version is a data migration.
 */
const FINGERPRINT_KEY_INFO = 'roviq:identifier-fingerprint:v1';

/** Reads a 64-character hex key (32 bytes) from the environment; refuses any other shape. */
function readKey(config: ConfigService, name: string): Buffer {
  return parseKey(config.getOrThrow<string>(name), name);
}

function parseKey(hexKey: string, name: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) {
    throw new Error(
      `${name} must be a 64-character hex string (32 bytes). ` +
        "Generate with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  return Buffer.from(hexKey, 'hex');
}

/** AES-256-GCM; the result is `IV (12B) + authTag (16B) + ciphertext`. */
function seal(key: Buffer, plaintext: string): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function open(key: Buffer, packed: Buffer): string {
  const iv = packed.subarray(0, IV_LENGTH);
  const authTag = packed.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = packed.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  // The tag length is fixed: without it Node accepts a tag cut down to 4 bytes.
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(authTag);
  return decipher.update(ciphertext, undefined, 'utf8') + decipher.final('utf8');
}

/** A key for one purpose, derived from the master key: knowing it does not give the master key. */
function deriveKey(masterKey: Buffer, info: string): Buffer {
  return Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), info, 32));
}

/**
 * Each part goes in with its byte length in front, so no two different lists of parts give the
 * same bytes ("ab" + "c" is not "a" + "bc", whatever characters the parts hold).
 */
function encodeParts(parts: readonly string[]): Buffer {
  return Buffer.concat(
    parts.flatMap((part) => {
      const bytes = Buffer.from(part, 'utf8');
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      return [length, bytes];
    }),
  );
}

/**
 * Encrypts identity fields (Aadhaar, PAN) with the key in `IDENTITY_ENCRYPTION_KEY`, and
 * fingerprints them with a second key derived from it.
 */
@Injectable()
export class IdentityCryptoService {
  private readonly key: Buffer;

  private readonly fingerprintKey: Buffer;

  constructor(config: ConfigService) {
    this.key = readKey(config, 'IDENTITY_ENCRYPTION_KEY');
    const nodeEnv = config.get<string>('NODE_ENV');
    if (this.key.every((byte) => byte === 0) && nodeEnv !== 'development' && nodeEnv !== 'test') {
      throw new Error(
        'IDENTITY_ENCRYPTION_KEY: the all-zero development key is refused unless NODE_ENV is development or test',
      );
    }
    this.fingerprintKey = deriveKey(this.key, FINGERPRINT_KEY_INFO);
  }

  encrypt(plaintext: string): Buffer {
    return seal(this.key, plaintext);
  }

  decrypt(packed: Buffer): string {
    return open(this.key, packed);
  }

  /**
   * A keyed fingerprint of an identity number, for finding the same number again without
   * decrypting: HMAC-SHA-256 as 64 lowercase hex characters. Without the key it cannot be
   * reversed by trying every number, which a plain hash of a 12-digit number can.
   *
   * The same three arguments always give the same result; a different `scope`, `type` or
   * value gives an unrelated one. `scope` is the boundary inside which a number must be
   * unique (one institute, for example): equal numbers in two scopes cannot be matched.
   * The caller normalises the value first; nothing is trimmed or case-folded here.
   */
  fingerprint(scope: string, type: string, normalizedValue: string): string {
    for (const [name, part] of [
      ['scope', scope],
      ['type', type],
      ['value', normalizedValue],
    ] as const) {
      if (part.length === 0) throw new Error(`fingerprint: the ${name} is empty`);
    }
    return createHmac('sha256', this.fingerprintKey)
      .update(encodeParts([scope, type, normalizedValue]))
      .digest('hex');
  }
}

/**
 * Encrypts the provider access token of a messaging sender. A key of its own
 * (`MESSAGING_ENCRYPTION_KEY`): leaking one key does not open the other's data. Takes the key
 * itself, so each app builds it from its own configuration.
 */
export class MessagingTokenCipher {
  private readonly key: Buffer;

  constructor(hexKey: string) {
    this.key = parseKey(hexKey, 'MESSAGING_ENCRYPTION_KEY');
  }

  encrypt(token: string): Buffer {
    return seal(this.key, token);
  }

  decrypt(packed: Buffer): string {
    return open(this.key, packed);
  }
}
