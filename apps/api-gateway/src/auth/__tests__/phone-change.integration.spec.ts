/**
 * A signed-in person changes their own mobile number with a code sent to the new number's
 * WhatsApp, through the real mutations, the real tables and a Redis that stores. The code is read
 * from the notification event the gateway publishes.
 */
import assert from 'node:assert';
import { randomInt } from 'node:crypto';
import { mkAdminCtx, phoneNumbers, SYSTEM_USER_ID, withAdmin } from '@roviq/database';
import type { JetStreamClient } from '@roviq/nats-jetstream';
import type { AuthSecurityEvent } from '@roviq/notifications';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  createInMemoryRedis,
  createInstituteToken,
  createIntegrationApp,
  createMock,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq, inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { EMPTY } from 'rxjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../app/app.module.ts';
import { REDIS_KEYS } from '../redis-keys.ts';
import {
  SIGN_IN_CODE_MAX_ATTEMPTS,
  SIGN_IN_CODE_MAX_PER_DAY,
  SIGN_IN_TEST_CODE,
} from '../sign-in-code.service.ts';

const MY_PHONE = 'query { myPhoneNumber { countryCode number isVerified } }';
const REQUEST_CHANGE =
  'mutation ($n: String!) { requestPhoneChangeCode(mobileNumber: $n) { requestId sentToLastDigits resendAfterSeconds expiresInSeconds } }';
const CONFIRM =
  'mutation ($r: String!, $c: String!) { confirmPhoneChange(requestId: $r, code: $c) { countryCode number isVerified } }';
const SIGN_IN_REQUEST =
  'mutation ($n: String!) { requestSignInCode(mobileNumber: $n) { requestId } }';
const SIGN_IN_VERIFY =
  'mutation ($r: String!, $c: String!) { verifySignInCode(requestId: $r, code: $c) { login { accessToken } } }';
const PROFILE_PHONE =
  'mutation ($p: String!) { updateMyProfile(input: { phone: $p }) { nationality } }';

const ctx = mkAdminCtx('test:phone-change');
const newNumber = () => `7${randomInt(0, 1_000_000_000).toString().padStart(9, '0')}`;

interface PhoneRow {
  number: string;
  isVerified: boolean;
  isPrimary: boolean;
  updatedBy: string;
}

describe('Changing one’s own mobile number with a code (integration)', () => {
  let result: IntegrationAppResult;
  let redis: Redis;
  let emitted: AuthSecurityEvent[] = [];
  let me: TestInstitute;
  let typer: TestInstitute;
  let stranger: TestInstitute;
  let numberless: TestInstitute;
  const userIds: string[] = [];

  const tokenOf = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });

  async function addPhone(
    userId: string,
    number: string,
    options: { writtenBy?: string; isPrimary?: boolean; isVerified?: boolean } = {},
  ) {
    await withAdmin(result.db, ctx, (tx) =>
      tx.insert(phoneNumbers).values({
        userId,
        countryCode: '+91',
        number,
        isPrimary: options.isPrimary ?? true,
        isVerified: options.isVerified ?? false,
        label: 'personal',
        createdBy: options.writtenBy ?? userId,
        updatedBy: options.writtenBy ?? userId,
      }),
    );
  }

  async function phonesOf(userId: string): Promise<PhoneRow[]> {
    return withAdmin(result.db, ctx, (tx) =>
      tx
        .select({
          number: phoneNumbers.number,
          isVerified: phoneNumbers.isVerified,
          isPrimary: phoneNumbers.isPrimary,
          updatedBy: phoneNumbers.updatedBy,
        })
        .from(phoneNumbers)
        .where(eq(phoneNumbers.userId, userId))
        .orderBy(phoneNumbers.id),
    );
  }

  async function clearLimits(number: string) {
    await redis.del(
      `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:wait`,
      `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:day`,
    );
  }

  async function requestChange(token: string, number: string, fresh = true) {
    if (fresh) await clearLimits(number);
    emitted = [];
    const res = await gqlRequest<{
      requestPhoneChangeCode: { requestId: string; sentToLastDigits: string };
    }>(result.httpServer, { query: REQUEST_CHANGE, variables: { n: number }, token });
    return {
      answer: res.data?.requestPhoneChangeCode,
      code: res.errors?.[0]?.extensions?.code,
      event: emitted.at(-1),
    };
  }

  /** Asks for a code with fresh limits; fails the test when none was sent. */
  async function sentCode(token: string, number: string) {
    const sent = await requestChange(token, number);
    assert(sent.answer && sent.event?.metadata.otp);
    return { requestId: sent.answer.requestId, otp: sent.event.metadata.otp };
  }

  async function confirm(token: string, requestId: string, code: string) {
    const res = await gqlRequest<{
      confirmPhoneChange: { countryCode: string; number: string; isVerified: boolean };
    }>(result.httpServer, { query: CONFIRM, variables: { r: requestId, c: code }, token });
    return { data: res.data?.confirmPhoneChange, code: res.errors?.[0]?.extensions?.code };
  }

  /** Whether a sign-in code for the number would reach this person. */
  async function signInCodeReaches(number: string, userId: string) {
    await clearLimits(number);
    emitted = [];
    const res = await gqlRequest(result.httpServer, {
      query: SIGN_IN_REQUEST,
      variables: { n: number },
    });
    expect(res.errors).toBeUndefined();
    return emitted.at(-1)?.userId === userId;
  }

  const wrongCode = (otp: string) => (otp === '000000' ? '111111' : '000000');

  /** Recorded by whoever created the account, so it signs the person in already. */
  const oldNumber = newNumber();
  /** Typed by the person on their own profile before codes were needed, never verified. */
  const typedNumber = newNumber();

  beforeAll(async () => {
    const nats = createMock<JetStreamClient>({
      emit: vi.fn((pattern: string, payload: unknown) => {
        if (pattern === 'NOTIFICATION.auth.security') emitted.push(payload as AuthSecurityEvent);
        return EMPTY;
      }),
    });
    redis = createInMemoryRedis();
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [
        { provide: 'JETSTREAM_CLIENT', useValue: nats },
        { provide: REDIS_CLIENT, useValue: redis },
        { provide: SIGN_IN_TEST_CODE, useValue: null },
      ],
    });
    me = await createTestInstitute(result.db);
    typer = await createTestInstitute(result.db);
    stranger = await createTestInstitute(result.db);
    numberless = await createTestInstitute(result.db);
    userIds.push(me.userId, typer.userId, stranger.userId, numberless.userId);
    await addPhone(me.userId, oldNumber, { writtenBy: SYSTEM_USER_ID });
    await addPhone(typer.userId, typedNumber);
  });

  afterAll(async () => {
    await withAdmin(result.db, ctx, (tx) =>
      tx.delete(phoneNumbers).where(inArray(phoneNumbers.userId, userIds)),
    );
    await result?.close();
  });

  beforeEach(() => {
    emitted = [];
  });

  it('should show the person’s own primary number and whether it is verified', async () => {
    const res = await gqlRequest<{ myPhoneNumber: unknown }>(result.httpServer, {
      query: MY_PHONE,
      token: tokenOf(me),
    });
    expect(res.data?.myPhoneNumber).toEqual({
      countryCode: '+91',
      number: oldNumber,
      isVerified: false,
    });
    const none = await gqlRequest<{ myPhoneNumber: unknown }>(result.httpServer, {
      query: MY_PHONE,
      token: tokenOf(numberless),
    });
    expect(none.data?.myPhoneNumber).toBeNull();
  });

  it('should leave no way to change one’s own number without a code', async () => {
    await expect(
      gqlRequest(result.httpServer, {
        query: PROFILE_PHONE,
        variables: { p: newNumber() },
        token: tokenOf(me),
      }),
    ).rejects.toThrow(/Field \\"phone\\" is not defined by type \\"UpdateMyProfileInput\\"/);
    expect(await phonesOf(me.userId)).toEqual([
      expect.objectContaining({ number: oldNumber, isVerified: false }),
    ]);
  });

  it('should refuse a text that is not a mobile number, and send nothing', async () => {
    expect(await requestChange(tokenOf(me), 'not-a-number')).toEqual({
      answer: undefined,
      code: 'MOBILE_NUMBER_INVALID',
      event: undefined,
    });
  });

  describe('a change to a new number', () => {
    const next = newNumber();

    it('should send the code to the new number’s WhatsApp only, and change nothing yet', async () => {
      const { answer, event } = await requestChange(tokenOf(me), next);
      expect(answer?.sentToLastDigits).toBe(next.slice(-4));
      expect(event).toEqual({
        tenantId: null,
        userId: me.userId,
        eventType: 'SIGN_IN_CODE',
        metadata: { otp: expect.stringMatching(/^\d{6}$/), recipientPhone: `+91${next}` },
        scope: 'institute',
        resellerId: null,
      });
      expect(await phonesOf(me.userId)).toEqual([
        expect.objectContaining({ number: oldNumber, isVerified: false }),
      ]);
      // The old number keeps working until the new one is confirmed.
      expect(await signInCodeReaches(oldNumber, me.userId)).toBe(true);
    });

    it('should change nothing on a wrong or an expired code', async () => {
      const { requestId, otp } = await sentCode(tokenOf(me), next);
      expect(await confirm(tokenOf(me), requestId, wrongCode(otp))).toEqual({
        data: undefined,
        code: 'SIGN_IN_CODE_INVALID',
      });

      const expired = await sentCode(tokenOf(me), next);
      await redis.del(`${REDIS_KEYS.SIGN_IN_CODE}${expired.requestId}`);
      expect((await confirm(tokenOf(me), expired.requestId, expired.otp)).code).toBe(
        'SIGN_IN_CODE_INVALID',
      );
      expect(await phonesOf(me.userId)).toEqual([
        expect.objectContaining({ number: oldNumber, isVerified: false }),
      ]);
    });

    it('should refuse the right code after the guesses are used up', async () => {
      const { requestId, otp } = await sentCode(tokenOf(me), next);
      for (let i = 0; i < SIGN_IN_CODE_MAX_ATTEMPTS; i++) {
        expect((await confirm(tokenOf(me), requestId, wrongCode(otp))).code).toBe(
          'SIGN_IN_CODE_INVALID',
        );
      }
      expect((await confirm(tokenOf(me), requestId, otp)).code).toBe('SIGN_IN_CODE_INVALID');
      expect((await phonesOf(me.userId))[0].number).toBe(oldNumber);
    });

    it('should refuse another person who holds the request and its code', async () => {
      const { requestId, otp } = await sentCode(tokenOf(me), next);
      expect(await confirm(tokenOf(stranger), requestId, otp)).toEqual({
        data: undefined,
        code: 'SIGN_IN_CODE_INVALID',
      });
      expect(await phonesOf(stranger.userId)).toEqual([]);
      expect((await phonesOf(me.userId))[0].number).toBe(oldNumber);
    });

    it('should keep a change code and a sign-in code apart', async () => {
      const own = await sentCode(tokenOf(me), next);
      const signIn = await gqlRequest(result.httpServer, {
        query: SIGN_IN_VERIFY,
        variables: { r: own.requestId, c: own.otp },
      });
      expect(signIn.errors?.[0]?.extensions?.code).toBe('SIGN_IN_CODE_INVALID');

      await clearLimits(oldNumber);
      emitted = [];
      const res = await gqlRequest<{ requestSignInCode: { requestId: string } }>(
        result.httpServer,
        { query: SIGN_IN_REQUEST, variables: { n: oldNumber } },
      );
      const otp = emitted.at(-1)?.metadata.otp;
      assert(res.data && otp);
      expect((await confirm(tokenOf(me), res.data.requestSignInCode.requestId, otp)).code).toBe(
        'SIGN_IN_CODE_INVALID',
      );
    });

    it('should save the new number verified, once, as the person’s own change', async () => {
      const { requestId, otp } = await sentCode(tokenOf(me), next);
      expect(await confirm(tokenOf(me), requestId, otp)).toEqual({
        data: { countryCode: '+91', number: next, isVerified: true },
        code: undefined,
      });
      expect(await phonesOf(me.userId)).toEqual([
        { number: next, isVerified: true, isPrimary: true, updatedBy: me.userId },
      ]);
      expect((await confirm(tokenOf(me), requestId, otp)).code).toBe('SIGN_IN_CODE_INVALID');

      expect(await signInCodeReaches(next, me.userId)).toBe(true);
      expect(await signInCodeReaches(oldNumber, me.userId)).toBe(false);
    });

    it('should refuse the saved number once it is verified, and send nothing', async () => {
      expect(await requestChange(tokenOf(me), next)).toEqual({
        answer: undefined,
        code: 'PHONE_NUMBER_ALREADY_VERIFIED',
        event: undefined,
      });
    });
  });

  it('should verify a saved, unverified number that is sent again', async () => {
    expect(await signInCodeReaches(typedNumber, typer.userId)).toBe(false);
    const { requestId, otp } = await sentCode(tokenOf(typer), typedNumber);
    expect((await confirm(tokenOf(typer), requestId, otp)).data?.isVerified).toBe(true);
    expect(await phonesOf(typer.userId)).toEqual([
      { number: typedNumber, isVerified: true, isPrimary: true, updatedBy: typer.userId },
    ]);
    expect(await signInCodeReaches(typedNumber, typer.userId)).toBe(true);
  });

  it('should add a primary number for a person who has none', async () => {
    const number = newNumber();
    const { requestId, otp } = await sentCode(tokenOf(numberless), number);
    expect((await confirm(tokenOf(numberless), requestId, otp)).data?.number).toBe(number);
    expect(await phonesOf(numberless.userId)).toEqual([
      { number, isVerified: true, isPrimary: true, updatedBy: numberless.userId },
    ]);
  });

  it('should refuse a number another account has verified, and change nothing', async () => {
    const taken = newNumber();
    await addPhone(stranger.userId, taken, { writtenBy: SYSTEM_USER_ID, isVerified: true });
    const before = await phonesOf(me.userId);
    const { requestId, otp } = await sentCode(tokenOf(me), taken);
    expect(await confirm(tokenOf(me), requestId, otp)).toEqual({
      data: undefined,
      code: 'PHONE_NUMBER_VERIFIED_ELSEWHERE',
    });
    expect(await phonesOf(me.userId)).toEqual(before);
  });

  it('should share the daily limit with sign-in codes', async () => {
    const capped = newNumber();
    await clearLimits(capped);
    for (let i = 0; i < SIGN_IN_CODE_MAX_PER_DAY; i++) {
      await redis.del(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${capped}:wait`);
      const res = await gqlRequest(result.httpServer, {
        query: SIGN_IN_REQUEST,
        variables: { n: capped },
      });
      expect(res.errors).toBeUndefined();
    }
    await redis.del(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${capped}:wait`);
    expect(await requestChange(tokenOf(me), capped, false)).toEqual({
      answer: undefined,
      code: 'SIGN_IN_CODE_LIMIT_REACHED',
      event: undefined,
    });
  });
});
