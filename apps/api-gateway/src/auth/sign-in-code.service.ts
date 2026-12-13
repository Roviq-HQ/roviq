import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  type AuthUser,
  assertOwnSession,
  BusinessException,
  ErrorCode,
  isPlaceholderEmail,
} from '@roviq/common-types';
import { EventBusService } from '@roviq/event-bus';
import type { AuthSecurityEvent } from '@roviq/notifications';
import { NOTIFICATION_SUBJECTS } from '@roviq/notifications';
import { REDIS_CLIENT } from '@roviq/redis';
import type { Redis } from 'ioredis';
import { AuthService, assertNewPasswordAccepted } from './auth.service.ts';
import { AuthEventService } from './auth-event.service.ts';
import type { OwnCodeRequest, SignInCodeRequest, SignInCodeResult } from './dto/sign-in-code.ts';
import type { RequestMeta } from './gql-context.ts';
import { REDIS_KEYS } from './redis-keys.ts';
import {
  type OwnPhoneRecord,
  type SignInCodeAccountRecord,
  SignInCodeRepository,
} from './repositories/sign-in-code.repository.ts';
import { parseSignInIdentifier } from './sign-in-identifier.ts';

export const SIGN_IN_CODE_TTL_SECONDS = 10 * 60;
export const SIGN_IN_CODE_RESEND_AFTER_SECONDS = 30;
export const SIGN_IN_CODE_MAX_ATTEMPTS = 5;
/** Codes one number may be sent in a day. With 5 guesses each, that bounds guessing to 25 a day. */
export const SIGN_IN_CODE_MAX_PER_DAY = 5;
/** A number on more accounts than this is an office number, not a person's: it opens nothing. */
export const SIGN_IN_CODE_MAX_ACCOUNTS = 10;
export const SIGN_IN_ACCOUNT_SELECTION_TTL_SECONDS = 5 * 60;
const DAY_SECONDS = 24 * 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Injection token of the fixed code of development and test stacks; null everywhere else. */
export const SIGN_IN_TEST_CODE = 'SIGN_IN_TEST_CODE';

/**
 * The environment check already refuses the variable outside development and test; checked here
 * too, because a fixed code is a master key.
 */
export function signInTestCodeFrom(config: ConfigService): string | null {
  const nodeEnv = config.get<string>('NODE_ENV');
  if (nodeEnv !== 'development' && nodeEnv !== 'test') return null;
  return config.get<string>('SIGN_IN_TEST_CODE') ?? null;
}

/**
 * The mailbox a sign-in code also goes to: only when the number opens one account, so one
 * account's mailbox never opens another account that shares the number.
 */
export function signInCodeEmail(accounts: readonly SignInCodeAccountRecord[]): string | null {
  if (accounts.length !== 1) return null;
  const email = accounts[0].verifiedEmail;
  return email !== null && !isPlaceholderEmail(email) ? email : null;
}

const hashCode = (code: string) => createHash('sha256').update(code).digest();

/** What a request leaves in Redis. An unknown number leaves one too, with no account in it. */
interface PendingCode {
  codeHash: string;
  phone: { countryCode: string; number: string };
  userIds: string[];
  /** Set on a code a signed-in person asked for: it proves them, and never signs anyone in. */
  purpose?: 'SET_PASSWORD' | 'VERIFY_PHONE';
  /** The phone row a `VERIFY_PHONE` code proves. */
  phoneNumberId?: string;
}

type Phone = { countryCode: string; number: string };

function parsePending(raw: string): PendingCode {
  return JSON.parse(raw);
}

const phoneNotFound = () =>
  new BusinessException(ErrorCode.PHONE_NUMBER_NOT_FOUND, 'Phone number not found');

const alreadyVerified = () =>
  new BusinessException(ErrorCode.PHONE_NUMBER_ALREADY_VERIFIED, 'The number is verified already');

const invalidCode = () =>
  new BusinessException(ErrorCode.SIGN_IN_CODE_INVALID, 'The code is wrong or has expired');

function parseUserIds(raw: string): string[] {
  return JSON.parse(raw);
}

/**
 * Sign-in to the institute portal with a code sent to a mobile number's WhatsApp. Receiving the
 * code proves the phone is in the person's hand, so it opens every account that carries the
 * number (see `SignInCodeRepository.findAccountsByPhone` for which numbers count). The same code
 * also goes to the verified e-mail of a number's only account (`signInCodeEmail`).
 */
@Injectable()
export class SignInCodeService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly accounts: SignInCodeRepository,
    private readonly authService: AuthService,
    private readonly authEvents: AuthEventService,
    private readonly eventBus: EventBusService,
    /** Set on development and test stacks only: the code of every request. */
    @Inject(SIGN_IN_TEST_CODE) private readonly testCode: string | null,
  ) {}

  /** Sends a code when the number opens an account, and answers the same when it does not. */
  async request(mobileNumber: string): Promise<SignInCodeRequest> {
    const { phone, key } = parseSignInIdentifier(mobileNumber);
    if (!phone) {
      throw new BusinessException(ErrorCode.MOBILE_NUMBER_INVALID, 'Not a mobile number');
    }

    await this.spendRequest(key);
    const found = (await this.accounts.findAccountsByPhone(phone, SIGN_IN_CODE_MAX_ACCOUNTS)) ?? [];
    return this.issue(
      phone,
      key,
      found.map((account) => account.userId),
      { email: signInCodeEmail(found) },
    );
  }

  /**
   * Sends a code to the signed-in person's own number, to prove they hold it before a password
   * is set. The number must be one that could sign them in (`findAccountsByPhone`).
   */
  async requestForPassword(actor: AuthUser): Promise<OwnCodeRequest> {
    assertOwnSession(actor);
    const phone = await this.ownCodeNumber(actor);
    if (!phone) {
      throw new BusinessException(
        ErrorCode.SIGN_IN_CODE_NO_NUMBER,
        'No mobile number on this account can receive a code',
      );
    }
    const key = `${phone.countryCode}${phone.number}`;
    await this.spendRequest(key);
    // WhatsApp only: this code proves the person holds the number.
    const sent = await this.issue(phone, key, [actor.userId], {
      purpose: 'SET_PASSWORD',
      email: null,
    });
    return { ...sent, sentToLastDigits: phone.number.slice(-4) };
  }

  /** Sets the password of the signed-in person who typed the code `requestForPassword` sent. */
  async setPasswordWithCode(
    actor: AuthUser,
    requestId: string,
    code: string,
    newPassword: string,
    meta?: RequestMeta,
  ): Promise<void> {
    assertOwnSession(actor);
    // Before the code is spent: a refused password must not cost the person a new code.
    assertNewPasswordAccepted(newPassword);
    const pending = await this.consume(requestId, code, 'SET_PASSWORD', meta);
    // The number must still be the caller's: it may have changed since the request.
    const still = await this.ownCodeNumber(actor);
    if (
      !pending.userIds.includes(actor.userId) ||
      still?.countryCode !== pending.phone.countryCode ||
      still.number !== pending.phone.number
    ) {
      throw invalidCode();
    }
    await this.authService.setPasswordAfterCode(actor, newPassword, meta);
  }

  /** The signed-in person's own numbers, with whether each is verified. */
  async listOwnPhones(actor: AuthUser): Promise<OwnPhoneRecord[]> {
    return this.accounts.listOwnPhones(actor);
  }

  /**
   * Sends a code to one of the signed-in person's own numbers, to verify it. A row of anyone
   * else answers like an id of no row. Counts against the number's daily limit of sign-in codes.
   */
  async requestPhoneVerification(actor: AuthUser, phoneNumberId: string): Promise<OwnCodeRequest> {
    assertOwnSession(actor);
    const own = UUID.test(phoneNumberId)
      ? await this.accounts.findOwnPhone(actor, phoneNumberId)
      : null;
    if (!own) throw phoneNotFound();
    if (own.isVerified) throw alreadyVerified();
    const phone = { countryCode: own.countryCode, number: own.number };
    const key = `${phone.countryCode}${phone.number}`;
    await this.spendRequest(key);
    // WhatsApp only: the code proves the number.
    const sent = await this.issue(phone, key, [actor.userId], {
      purpose: 'VERIFY_PHONE',
      phoneNumberId: own.id,
      email: null,
    });
    return { ...sent, sentToLastDigits: phone.number.slice(-4) };
  }

  /** Marks the number verified when the code `requestPhoneVerification` sent is typed back. */
  async verifyPhone(
    actor: AuthUser,
    phoneNumberId: string,
    requestId: string,
    code: string,
    meta?: RequestMeta,
  ): Promise<OwnPhoneRecord> {
    assertOwnSession(actor);
    const pending = await this.consume(requestId, code, 'VERIFY_PHONE', meta);
    if (pending.phoneNumberId !== phoneNumberId || !pending.userIds.includes(actor.userId)) {
      throw invalidCode();
    }
    const result = await this.accounts.markOwnPhoneVerified(actor, phoneNumberId, pending.phone);
    switch (result.kind) {
      case 'verified':
        return result.phone;
      case 'already_verified':
        throw alreadyVerified();
      case 'verified_elsewhere':
        throw new BusinessException(
          ErrorCode.PHONE_NUMBER_VERIFIED_ELSEWHERE,
          'Another account has verified this number',
        );
      case 'changed':
        // The number was changed or removed after the code was sent.
        throw invalidCode();
    }
  }

  /** The first number of the account that a sign-in code would open it with. */
  private async ownCodeNumber(actor: AuthUser): Promise<Phone | null> {
    const { userId } = actor;
    for (const phone of await this.accounts.findOwnPhones(actor)) {
      const opens = await this.accounts.findAccountsByPhone(phone, SIGN_IN_CODE_MAX_ACCOUNTS);
      if (opens?.some((account) => account.userId === userId)) return phone;
    }
    return null;
  }

  /** Both limits count every request for the number, whether or not an account carries it. */
  private async spendRequest(key: string): Promise<void> {
    const numberKey = `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}${key}`;
    const waited = await this.redis.set(
      `${numberKey}:wait`,
      '1',
      'EX',
      SIGN_IN_CODE_RESEND_AFTER_SECONDS,
      'NX',
    );
    if (waited !== 'OK') {
      throw new BusinessException(ErrorCode.SIGN_IN_CODE_TOO_SOON, 'A code was sent a moment ago');
    }
    const sentToday = await this.redis.incr(`${numberKey}:day`);
    if (sentToday === 1) await this.redis.expire(`${numberKey}:day`, DAY_SECONDS);
    // A stack with the fixed test code is signed in to all day by tests and agents.
    if (sentToday > SIGN_IN_CODE_MAX_PER_DAY && this.testCode === null) {
      throw new BusinessException(
        ErrorCode.SIGN_IN_CODE_LIMIT_REACHED,
        'No more codes can be sent to this number today',
      );
    }
  }

  /** Stores a new code and sends it when an account is behind it. */
  private async issue(
    phone: Phone,
    key: string,
    userIds: string[],
    send: { purpose?: PendingCode['purpose']; phoneNumberId?: string; email: string | null },
  ): Promise<SignInCodeRequest> {
    const { purpose, phoneNumberId, email } = send;
    const code = this.testCode ?? randomInt(0, 1_000_000).toString().padStart(6, '0');
    const requestId = randomUUID();
    const pending: PendingCode = {
      codeHash: hashCode(code).toString('hex'),
      phone,
      userIds,
      ...(purpose ? { purpose } : {}),
      ...(phoneNumberId ? { phoneNumberId } : {}),
    };
    await this.redis.set(
      `${REDIS_KEYS.SIGN_IN_CODE}${requestId}`,
      JSON.stringify(pending),
      'EX',
      SIGN_IN_CODE_TTL_SECONDS,
    );

    const [first] = userIds;
    if (first) {
      const event: AuthSecurityEvent = {
        tenantId: null,
        // The message is one, whoever on the number reads it: the first account carries it.
        userId: first,
        eventType: 'SIGN_IN_CODE',
        metadata: {
          otp: code,
          recipientPhone: key,
          ...(email !== null ? { recipientEmail: email } : {}),
        },
        scope: 'institute',
        resellerId: null,
      };
      this.eventBus.emit(NOTIFICATION_SUBJECTS.AUTH_SECURITY, event);
    }

    return {
      requestId,
      resendAfterSeconds: SIGN_IN_CODE_RESEND_AFTER_SECONDS,
      expiresInSeconds: SIGN_IN_CODE_TTL_SECONDS,
    };
  }

  /** Signs in, or lists the accounts to choose from. One error for wrong, expired and used-up codes. */
  async verify(requestId: string, code: string, meta?: RequestMeta): Promise<SignInCodeResult> {
    const invalid = invalidCode;
    const pending = await this.consume(requestId, code, undefined, meta);

    // Read again: an account may have been deactivated, or its number changed, since the request.
    const now =
      (await this.accounts.findAccountsByPhone(pending.phone, SIGN_IN_CODE_MAX_ACCOUNTS)) ?? [];
    const open = now.filter((account) => pending.userIds.includes(account.userId));
    if (open.length === 0) throw invalid();
    if (open.length === 1) {
      return {
        login: await this.authService.instituteLoginByUserId(open[0].userId, 'whatsapp_code', meta),
      };
    }

    const selectionToken = randomBytes(32).toString('base64url');
    await this.redis.set(
      `${REDIS_KEYS.SIGN_IN_ACCOUNTS}${selectionToken}`,
      JSON.stringify(open.map((account) => account.userId)),
      'EX',
      SIGN_IN_ACCOUNT_SELECTION_TTL_SECONDS,
    );
    return {
      requiresAccountSelection: true,
      selectionToken,
      accounts: open.map(({ userId, firstName, lastName, institutes }) => ({
        userId,
        firstName,
        lastName,
        institutes,
      })),
    };
  }

  /**
   * Spends one guess, and the code itself when it is right. One error for a wrong, expired,
   * used-up code and for a code asked for another purpose.
   */
  private async consume(
    requestId: string,
    code: string,
    purpose: PendingCode['purpose'],
    meta?: RequestMeta,
  ): Promise<PendingCode> {
    if (!UUID.test(requestId)) throw invalidCode();

    const codeKey = `${REDIS_KEYS.SIGN_IN_CODE}${requestId}`;
    const attemptsKey = `${codeKey}:attempts`;
    // Counted before the comparison, so parallel guesses cannot exceed the limit.
    const attempts = await this.redis.incr(attemptsKey);
    if (attempts === 1) await this.redis.expire(attemptsKey, SIGN_IN_CODE_TTL_SECONDS);
    const raw = await this.redis.get(codeKey);
    if (!raw || attempts > SIGN_IN_CODE_MAX_ATTEMPTS) {
      await this.redis.del(codeKey, attemptsKey);
      throw invalidCode();
    }
    const pending = parsePending(raw);
    if (pending.purpose !== purpose) throw invalidCode();
    if (!timingSafeEqual(Buffer.from(pending.codeHash, 'hex'), hashCode(code))) {
      this.emitFailed(pending.userIds, meta);
      throw invalidCode();
    }
    // A code is used once: of two parallel right answers only the one that removes it goes on.
    if ((await this.redis.del(codeKey)) !== 1) throw invalidCode();
    await this.redis.del(attemptsKey);
    return pending;
  }

  /** Signs in to one of the accounts `verify` listed. The token is spent by any call. */
  async selectAccount(selectionToken: string, userId: string, meta?: RequestMeta) {
    const raw = await this.redis.getdel(`${REDIS_KEYS.SIGN_IN_ACCOUNTS}${selectionToken}`);
    // An account outside the list answers like a token that ran out.
    if (!raw || !parseUserIds(raw).includes(userId)) {
      throw new BusinessException(ErrorCode.SESSION_EXPIRED, 'Invalid or expired selection token');
    }
    return this.authService.instituteLoginByUserId(userId, 'whatsapp_code', meta);
  }

  private emitFailed(userIds: string[], meta?: RequestMeta): void {
    this.authEvents
      .emit({
        userId: userIds.length === 1 ? userIds[0] : undefined,
        type: 'LOGIN_FAILED',
        portal: 'institute',
        authMethod: 'whatsapp_code',
        failureReason: 'SIGN_IN_CODE_INVALID',
        ip: meta?.ip,
        userAgent: meta?.userAgent,
      })
      .catch(() => {});
  }
}
