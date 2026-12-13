/**
 * A signed-in person verifies one of their own mobile numbers with a code sent to its WhatsApp,
 * through the real mutations, the real tables and a Redis that stores. The code is read from the
 * notification event the gateway publishes.
 */
import assert from 'node:assert';
import { randomInt } from 'node:crypto';
import { mkAdminCtx, phoneNumbers, SYSTEM_USER_ID, userProfiles, withAdmin } from '@roviq/database';
import type { JetStreamClient } from '@roviq/nats-jetstream';
import type { AuthSecurityEvent } from '@roviq/notifications';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  cleanupTestTeacher,
  createInMemoryRedis,
  createInstituteToken,
  createIntegrationApp,
  createMock,
  createTestInstitute,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestTeacher,
} from '@roviq/testing/integration';
import { eq, inArray } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { EMPTY } from 'rxjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { foreignIdRequests } from '../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../app/app.module.ts';
import { REDIS_KEYS } from '../redis-keys.ts';
import {
  SIGN_IN_CODE_MAX_ATTEMPTS,
  SIGN_IN_CODE_MAX_PER_DAY,
  SIGN_IN_TEST_CODE,
} from '../sign-in-code.service.ts';

const MY_PHONES = 'query { myPhoneNumbers { id countryCode number isPrimary isVerified } }';
const REQUEST_CODE =
  'mutation ($p: ID!) { requestPhoneVerificationCode(phoneNumberId: $p) { requestId sentToLastDigits resendAfterSeconds expiresInSeconds } }';
const VERIFY =
  'mutation ($p: ID!, $r: String!, $c: String!) { verifyPhoneNumber(phoneNumberId: $p, requestId: $r, code: $c) { id number isVerified } }';
const SIGN_IN_REQUEST =
  'mutation ($n: String!) { requestSignInCode(mobileNumber: $n) { requestId } }';
const SIGN_IN_VERIFY =
  'mutation ($r: String!, $c: String!) { verifySignInCode(requestId: $r, code: $c) { login { accessToken } } }';
const UPDATE_PHONE =
  'mutation ($p: String!) { updateMyProfile(input: { phone: $p }) { nationality } }';

const ctx = mkAdminCtx('test:phone-verification');
const newNumber = () => `7${randomInt(0, 1_000_000_000).toString().padStart(9, '0')}`;

interface PhoneRow {
  id: string;
  number: string;
  isVerified: boolean;
  updatedBy: string;
}

describe('Verifying one’s own mobile number (integration)', () => {
  let result: IntegrationAppResult;
  let redis: Redis;
  let emitted: AuthSecurityEvent[] = [];
  let me: TestInstitute;
  let colleague: TestTeacher;
  let stranger: TestInstitute;
  let myToken: string;
  const userIds: string[] = [];

  async function addPhone(
    userId: string,
    options: {
      writtenBy?: string;
      isPrimary?: boolean;
      isVerified?: boolean;
      number?: string;
    } = {},
  ) {
    const number = options.number ?? newNumber();
    const [row] = await withAdmin(result.db, ctx, (tx) =>
      tx
        .insert(phoneNumbers)
        .values({
          userId,
          countryCode: '+91',
          number,
          isPrimary: options.isPrimary ?? false,
          isVerified: options.isVerified ?? false,
          label: 'personal',
          createdBy: options.writtenBy ?? userId,
          updatedBy: options.writtenBy ?? userId,
        })
        .returning({ id: phoneNumbers.id }),
    );
    return { id: row.id, number };
  }

  async function phoneRows(ids: string[]): Promise<PhoneRow[]> {
    return withAdmin(result.db, ctx, (tx) =>
      tx
        .select({
          id: phoneNumbers.id,
          number: phoneNumbers.number,
          isVerified: phoneNumbers.isVerified,
          updatedBy: phoneNumbers.updatedBy,
        })
        .from(phoneNumbers)
        .where(inArray(phoneNumbers.id, ids))
        .orderBy(phoneNumbers.id),
    );
  }

  async function clearLimits(number: string) {
    await redis.del(
      `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:wait`,
      `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:day`,
    );
  }

  const withForeignId = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [colleaguePhone.id, strangerPhone.id],
    callerTokens: () => [myToken],
    specFile: import.meta.filename,
  });

  async function requestCode(phoneNumberId: string, token = myToken) {
    emitted = [];
    const res = await withForeignId<{
      requestPhoneVerificationCode: { requestId: string; sentToLastDigits: string };
    }>({ query: REQUEST_CODE, variables: { p: phoneNumberId }, token });
    return {
      answer: res.data?.requestPhoneVerificationCode,
      code: res.errors?.[0]?.extensions?.code,
      event: emitted.at(-1),
    };
  }

  async function verify(phoneNumberId: string, requestId: string, code: string) {
    const res = await withForeignId<{
      verifyPhoneNumber: { id: string; number: string; isVerified: boolean };
    }>({ query: VERIFY, variables: { p: phoneNumberId, r: requestId, c: code }, token: myToken });
    return { data: res.data?.verifyPhoneNumber, code: res.errors?.[0]?.extensions?.code };
  }

  /** Asks for a verification code with fresh limits; fails the test when none was sent. */
  async function sentCode(phone: { id: string; number: string }) {
    await clearLimits(phone.number);
    const sent = await requestCode(phone.id);
    assert(sent.answer && sent.event?.metadata.otp);
    return { requestId: sent.answer.requestId, otp: sent.event.metadata.otp };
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

  let primary: { id: string; number: string };
  let second: { id: string; number: string };
  let alreadyVerified: { id: string; number: string };
  let colleaguePhone: { id: string; number: string };
  let strangerPhone: { id: string; number: string };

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
    colleague = await createTestTeacher(result.db, me.tenantId);
    stranger = await createTestInstitute(result.db);
    userIds.push(me.userId, colleague.userId, stranger.userId);
    myToken = createInstituteToken({
      sub: me.userId,
      tenantId: me.tenantId,
      membershipId: me.membershipId,
      roleId: me.roleId,
    });
    await withAdmin(result.db, ctx, (tx) =>
      tx.insert(userProfiles).values({
        userId: me.userId,
        firstName: { en: 'Verifier' },
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
      }),
    );

    // Typed by each person on their own profile, so none opens sign-in by code yet.
    primary = await addPhone(me.userId, { isPrimary: true });
    second = await addPhone(me.userId);
    alreadyVerified = await addPhone(me.userId, { isVerified: true, writtenBy: SYSTEM_USER_ID });
    colleaguePhone = await addPhone(colleague.userId, { isPrimary: true });
    strangerPhone = await addPhone(stranger.userId, { isPrimary: true });
  });

  afterAll(async () => {
    await withAdmin(result.db, ctx, async (tx) => {
      await tx.delete(phoneNumbers).where(inArray(phoneNumbers.userId, userIds));
      await tx.delete(userProfiles).where(eq(userProfiles.userId, me.userId));
    });
    if (colleague) await cleanupTestTeacher(result.db, colleague);
    await result?.close();
  });

  beforeEach(() => {
    emitted = [];
  });

  it('should list only the person’s own numbers, the primary one first', async () => {
    const res = await gqlRequest<{
      myPhoneNumbers: { id: string; isPrimary: boolean; isVerified: boolean }[];
    }>(result.httpServer, { query: MY_PHONES, token: myToken });
    expect(res.errors).toBeUndefined();
    const phones = res.data?.myPhoneNumbers ?? [];
    expect(phones[0]).toMatchObject({ id: primary.id, isPrimary: true, isVerified: false });
    expect(phones.map((phone) => phone.id).sort()).toEqual(
      [primary.id, second.id, alreadyVerified.id].sort(),
    );
  });

  it('should refuse another person’s number, in the institute or outside it, like an unknown one', async () => {
    for (const foreign of [colleaguePhone, strangerPhone]) {
      await clearLimits(foreign.number);
      expect(await requestCode(foreign.id)).toEqual({
        answer: undefined,
        code: 'PHONE_NUMBER_NOT_FOUND',
        event: undefined,
      });
      // Nothing was counted against the number.
      expect(await redis.get(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${foreign.number}:day`)).toBe(
        null,
      );
    }
    expect((await requestCode('not-an-id')).code).toBe('PHONE_NUMBER_NOT_FOUND');
    expect(await phoneRows([colleaguePhone.id, strangerPhone.id])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: colleaguePhone.id, isVerified: false }),
        expect.objectContaining({ id: strangerPhone.id, isVerified: false }),
      ]),
    );
  });

  it('should refuse to verify another person’s number with the person’s own code', async () => {
    for (const foreign of [colleaguePhone, strangerPhone]) {
      const { requestId, otp } = await sentCode(second);
      expect(await verify(foreign.id, requestId, otp)).toEqual({
        data: undefined,
        code: 'SIGN_IN_CODE_INVALID',
      });
    }
    const rows = await phoneRows([second.id, colleaguePhone.id, strangerPhone.id]);
    expect(rows.every((row) => !row.isVerified)).toBe(true);
  });

  it('should refuse a number that is verified already, and send nothing', async () => {
    await clearLimits(alreadyVerified.number);
    expect(await requestCode(alreadyVerified.id)).toEqual({
      answer: undefined,
      code: 'PHONE_NUMBER_ALREADY_VERIFIED',
      event: undefined,
    });
  });

  it('should send the code to the number’s WhatsApp only, and refuse a wrong one', async () => {
    await clearLimits(second.number);
    const { answer, event } = await requestCode(second.id);
    expect(answer?.sentToLastDigits).toBe(second.number.slice(-4));
    expect(event).toEqual({
      tenantId: null,
      userId: me.userId,
      eventType: 'SIGN_IN_CODE',
      metadata: { otp: expect.stringMatching(/^\d{6}$/), recipientPhone: `+91${second.number}` },
      scope: 'institute',
      resellerId: null,
    });
    assert(answer && event?.metadata.otp);
    expect(await verify(second.id, answer.requestId, wrongCode(event.metadata.otp))).toEqual({
      data: undefined,
      code: 'SIGN_IN_CODE_INVALID',
    });
    expect((await phoneRows([second.id]))[0].isVerified).toBe(false);
  });

  it('should refuse an expired code', async () => {
    const { requestId, otp } = await sentCode(second);
    await redis.del(`${REDIS_KEYS.SIGN_IN_CODE}${requestId}`);
    expect((await verify(second.id, requestId, otp)).code).toBe('SIGN_IN_CODE_INVALID');
  });

  it('should refuse the right code after the guesses are used up', async () => {
    const { requestId, otp } = await sentCode(second);
    for (let i = 0; i < SIGN_IN_CODE_MAX_ATTEMPTS; i++) {
      expect((await verify(second.id, requestId, wrongCode(otp))).code).toBe(
        'SIGN_IN_CODE_INVALID',
      );
    }
    expect((await verify(second.id, requestId, otp)).code).toBe('SIGN_IN_CODE_INVALID');
    expect((await phoneRows([second.id]))[0].isVerified).toBe(false);
  });

  it('should keep a verification code and a sign-in code apart', async () => {
    const own = await sentCode(second);
    const signIn = await gqlRequest<{ verifySignInCode: unknown }>(result.httpServer, {
      query: SIGN_IN_VERIFY,
      variables: { r: own.requestId, c: own.otp },
    });
    expect(signIn.errors?.[0]?.extensions?.code).toBe('SIGN_IN_CODE_INVALID');

    // A number that opens an account receives a sign-in code; it does not verify the number.
    const opened = await addPhone(me.userId, { writtenBy: SYSTEM_USER_ID });
    await clearLimits(opened.number);
    const res = await gqlRequest<{ requestSignInCode: { requestId: string } }>(result.httpServer, {
      query: SIGN_IN_REQUEST,
      variables: { n: opened.number },
    });
    const otp = emitted.at(-1)?.metadata.otp;
    assert(res.data && otp);
    expect((await verify(opened.id, res.data.requestSignInCode.requestId, otp)).code).toBe(
      'SIGN_IN_CODE_INVALID',
    );
  });

  it('should share the daily limit with sign-in codes', async () => {
    const capped = await addPhone(me.userId);
    await clearLimits(capped.number);
    for (let i = 0; i < SIGN_IN_CODE_MAX_PER_DAY; i++) {
      await redis.del(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${capped.number}:wait`);
      const res = await gqlRequest(result.httpServer, {
        query: SIGN_IN_REQUEST,
        variables: { n: capped.number },
      });
      expect(res.errors).toBeUndefined();
    }
    await redis.del(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${capped.number}:wait`);
    expect(await requestCode(capped.id)).toEqual({
      answer: undefined,
      code: 'SIGN_IN_CODE_LIMIT_REACHED',
      event: undefined,
    });
  });

  it('should refuse a number another account has verified', async () => {
    const taken = await addPhone(stranger.userId, { isVerified: true, writtenBy: SYSTEM_USER_ID });
    const mine = await addPhone(me.userId, { number: taken.number });
    const { requestId, otp } = await sentCode(mine);
    expect(await verify(mine.id, requestId, otp)).toEqual({
      data: undefined,
      code: 'PHONE_NUMBER_VERIFIED_ELSEWHERE',
    });
    expect((await phoneRows([mine.id]))[0].isVerified).toBe(false);
  });

  it('should refuse the code when the number changed after it was sent', async () => {
    const { requestId, otp } = await sentCode(primary);
    const changedTo = newNumber();
    const update = await gqlRequest(result.httpServer, {
      query: UPDATE_PHONE,
      variables: { p: changedTo },
      token: myToken,
    });
    expect(update.errors).toBeUndefined();
    primary = { id: primary.id, number: changedTo };
    expect((await verify(primary.id, requestId, otp)).code).toBe('SIGN_IN_CODE_INVALID');
    expect((await phoneRows([primary.id]))[0]).toMatchObject({
      number: changedTo,
      isVerified: false,
    });
  });

  it('should verify the number once, after which a sign-in code reaches the person', async () => {
    expect(await signInCodeReaches(primary.number, me.userId)).toBe(false);

    const { requestId, otp } = await sentCode(primary);
    expect(await verify(primary.id, requestId, otp)).toEqual({
      data: { id: primary.id, number: primary.number, isVerified: true },
      code: undefined,
    });
    expect((await phoneRows([primary.id]))[0]).toMatchObject({
      isVerified: true,
      updatedBy: me.userId,
    });
    // The code was used once.
    expect((await verify(primary.id, requestId, otp)).code).toBe('SIGN_IN_CODE_INVALID');

    expect(await signInCodeReaches(primary.number, me.userId)).toBe(true);
  });

  it('should keep the verification when the same number is saved, and drop it when it changes', async () => {
    const save = async (phone: string) => {
      const res = await gqlRequest(result.httpServer, {
        query: UPDATE_PHONE,
        variables: { p: phone },
        token: myToken,
      });
      expect(res.errors).toBeUndefined();
    };

    await save(primary.number);
    expect((await phoneRows([primary.id]))[0].isVerified).toBe(true);

    const changedTo = newNumber();
    await save(changedTo);
    expect((await phoneRows([primary.id]))[0]).toMatchObject({
      number: changedTo,
      isVerified: false,
    });
    expect(await signInCodeReaches(changedTo, me.userId)).toBe(false);
  });
});
