import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { EventBusService } from '@roviq/event-bus';
import type { AuthSecurityEvent } from '@roviq/notifications';
import { NOTIFICATION_SUBJECTS } from '@roviq/notifications';
import { REDIS_CLIENT } from '@roviq/redis';
import type { Redis } from 'ioredis';
import { AuthService } from './auth.service.ts';
import { AuthEventService } from './auth-event.service.ts';
import type { SignInCodeRequest, SignInCodeResult } from './dto/sign-in-code.ts';
import type { RequestMeta } from './gql-context.ts';
import { REDIS_KEYS } from './redis-keys.ts';
import { SignInCodeRepository } from './repositories/sign-in-code.repository.ts';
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

const hashCode = (code: string) => createHash('sha256').update(code).digest();

/** What a request leaves in Redis. An unknown number leaves one too, with no account in it. */
interface PendingCode {
  codeHash: string;
  phone: { countryCode: string; number: string };
  userIds: string[];
}

function parsePending(raw: string): PendingCode {
  return JSON.parse(raw);
}

function parseUserIds(raw: string): string[] {
  return JSON.parse(raw);
}

/**
 * Sign-in to the institute portal with a code sent to a mobile number's WhatsApp. Receiving the
 * code proves the phone is in the person's hand, so it opens every account that carries the
 * number (see `SignInCodeRepository.findAccountsByPhone` for which numbers count).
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

    // Both limits count every request for the number, whether or not an account carries it.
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

    const found = (await this.accounts.findAccountsByPhone(phone, SIGN_IN_CODE_MAX_ACCOUNTS)) ?? [];
    const code = this.testCode ?? randomInt(0, 1_000_000).toString().padStart(6, '0');
    const requestId = randomUUID();
    const pending: PendingCode = {
      codeHash: hashCode(code).toString('hex'),
      phone,
      userIds: found.map((account) => account.userId),
    };
    await this.redis.set(
      `${REDIS_KEYS.SIGN_IN_CODE}${requestId}`,
      JSON.stringify(pending),
      'EX',
      SIGN_IN_CODE_TTL_SECONDS,
    );

    const [first] = found;
    if (first) {
      const event: AuthSecurityEvent = {
        tenantId: null,
        // The message is one, whoever on the number reads it: the first account carries it.
        userId: first.userId,
        eventType: 'SIGN_IN_CODE',
        metadata: { otp: code, recipientPhone: key },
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
    const invalid = () =>
      new BusinessException(ErrorCode.SIGN_IN_CODE_INVALID, 'The code is wrong or has expired');
    if (!UUID.test(requestId)) throw invalid();

    const codeKey = `${REDIS_KEYS.SIGN_IN_CODE}${requestId}`;
    const attemptsKey = `${codeKey}:attempts`;
    // Counted before the comparison, so parallel guesses cannot exceed the limit.
    const attempts = await this.redis.incr(attemptsKey);
    if (attempts === 1) await this.redis.expire(attemptsKey, SIGN_IN_CODE_TTL_SECONDS);
    const raw = await this.redis.get(codeKey);
    if (!raw || attempts > SIGN_IN_CODE_MAX_ATTEMPTS) {
      await this.redis.del(codeKey, attemptsKey);
      throw invalid();
    }
    const pending = parsePending(raw);
    if (!timingSafeEqual(Buffer.from(pending.codeHash, 'hex'), hashCode(code))) {
      this.emitFailed(pending.userIds, meta);
      throw invalid();
    }
    // A code signs in once: of two parallel right answers only the one that removes it goes on.
    if ((await this.redis.del(codeKey)) !== 1) throw invalid();
    await this.redis.del(attemptsKey);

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
    return { requiresAccountSelection: true, selectionToken, accounts: open };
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
