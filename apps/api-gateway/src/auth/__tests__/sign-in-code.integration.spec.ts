/**
 * Sign-in with a code sent to a mobile number's WhatsApp, through the real mutations, the real
 * tables and a Redis that stores. The code is read from the notification event the gateway
 * publishes: nothing else may carry it.
 */
import assert from 'node:assert';
import { randomInt } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { mkAdminCtx, phoneNumbers, SYSTEM_USER_ID, users, withAdmin } from '@roviq/database';
import type { JetStreamClient } from '@roviq/nats-jetstream';
import type { AuthSecurityEvent } from '@roviq/notifications';
import { REDIS_CLIENT } from '@roviq/redis';
import {
  createInMemoryRedis,
  createInstituteToken,
  createIntegrationApp,
  createMock,
  createTestInstitute,
  createTestReseller,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
  type TestReseller,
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

const REQUEST =
  'mutation ($n: String!) { requestSignInCode(mobileNumber: $n) { requestId resendAfterSeconds expiresInSeconds } }';
const VERIFY = `mutation ($r: String!, $c: String!) { verifySignInCode(requestId: $r, code: $c) {
  login { accessToken refreshToken user { id } requiresInstituteSelection }
  requiresAccountSelection selectionToken
  accounts { userId firstName lastName institutes { name roleName } }
} }`;
const SELECT =
  'mutation ($t: String!, $u: ID!) { selectSignInAccount(selectionToken: $t, userId: $u) { accessToken user { id } } }';
const ctx = mkAdminCtx('test:sign-in-code');
const newNumber = () => `8${randomInt(0, 1_000_000_000).toString().padStart(9, '0')}`;

interface VerifyData {
  verifySignInCode: {
    login: { accessToken: string | null; user: { id: string } | null } | null;
    requiresAccountSelection: boolean | null;
    selectionToken: string | null;
    accounts:
      | { userId: string; institutes: { name: { en: string }; roleName: { en: string } }[] }[]
      | null;
  };
}

describe('Sign-in with a WhatsApp code (integration)', () => {
  let result: IntegrationAppResult;
  let redis: Redis;
  let emitted: AuthSecurityEvent[] = [];
  let anita: TestInstitute;
  let child: TestInstitute;
  let stranger: TestInstitute;
  let selfTyped: TestInstitute;
  let suspended: TestInstitute;
  let reseller: TestReseller;
  /** On Anita's account only. */
  const ownNumber = newNumber();
  /** On Anita's and her child's accounts. */
  const familyNumber = newNumber();
  /** On three accounts, none of which a code may open. */
  const closedNumber = newNumber();
  const numbers = [ownNumber, familyNumber, closedNumber];

  async function addPhone(userId: string, number: string, writtenBy: string, isPrimary = false) {
    await withAdmin(result.db, ctx, (tx) =>
      tx.insert(phoneNumbers).values({
        userId,
        countryCode: '+91',
        number,
        isPrimary,
        label: isPrimary ? 'personal' : 'other',
        createdBy: writtenBy,
        updatedBy: writtenBy,
      }),
    );
  }

  /** Asks for a code; a fresh wait and daily count keep the tests independent. */
  async function request(number: string) {
    await redis.del(
      `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:wait`,
      `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:day`,
    );
    emitted = [];
    const res = await gqlRequest<{
      requestSignInCode: {
        requestId: string;
        resendAfterSeconds: number;
        expiresInSeconds: number;
      };
    }>(result.httpServer, { query: REQUEST, variables: { n: number } });
    expect(res.errors).toBeUndefined();
    assert(res.data);
    return { answer: res.data.requestSignInCode, event: emitted.at(-1) };
  }

  async function verify(requestId: string, code: string) {
    const res = await gqlRequest<VerifyData>(result.httpServer, {
      query: VERIFY,
      variables: { r: requestId, c: code },
    });
    return { data: res.data?.verifySignInCode, code: res.errors?.[0]?.extensions?.code };
  }

  async function select(selectionToken: string, userId: string) {
    const res = await gqlRequest<{
      selectSignInAccount: { accessToken: string; user: { id: string } };
    }>(result.httpServer, { query: SELECT, variables: { t: selectionToken, u: userId } });
    return { data: res.data?.selectSignInAccount, code: res.errors?.[0]?.extensions?.code };
  }

  // Sends the request again with an id of no row: an account that is not on the list must
  // answer exactly like one that does not exist.
  const withForeignId = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => stranger.userId,
    specFile: import.meta.filename,
  });

  const wrongCodeFor = (event: AuthSecurityEvent) =>
    event.metadata.otp === '000000' ? '111111' : '000000';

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
        // A developer's .env may hold the fixed test code; these tests are about real codes.
        { provide: SIGN_IN_TEST_CODE, useValue: null },
      ],
    });
    anita = await createTestInstitute(result.db);
    child = await createTestInstitute(result.db);
    stranger = await createTestInstitute(result.db);
    selfTyped = await createTestInstitute(result.db);
    suspended = await createTestInstitute(result.db);
    reseller = await createTestReseller(result.db);

    await addPhone(anita.userId, ownNumber, SYSTEM_USER_ID, true);
    await addPhone(anita.userId, familyNumber, SYSTEM_USER_ID);
    await addPhone(child.userId, familyNumber, SYSTEM_USER_ID, true);
    // The person typed it on their own profile, an account that is not active, and an account
    // with no institute membership.
    await addPhone(selfTyped.userId, closedNumber, selfTyped.userId, true);
    await addPhone(suspended.userId, closedNumber, SYSTEM_USER_ID, true);
    await addPhone(reseller.userId, closedNumber, SYSTEM_USER_ID, true);
    await withAdmin(result.db, ctx, (tx) =>
      tx.update(users).set({ status: 'SUSPENDED' }).where(eq(users.id, suspended.userId)),
    );
  });

  afterAll(async () => {
    await withAdmin(result.db, ctx, async (tx) => {
      await tx.delete(phoneNumbers).where(inArray(phoneNumbers.number, numbers));
      await tx.update(users).set({ status: 'ACTIVE' }).where(eq(users.id, suspended.userId));
    });
    await result?.close();
  });

  beforeEach(() => {
    emitted = [];
  });

  it('should send the code only in the notification event, to the canonical number', async () => {
    const { answer, event } = await request(`0${ownNumber.slice(0, 5)} ${ownNumber.slice(5)}`);

    expect(answer).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      resendAfterSeconds: 30,
      expiresInSeconds: 600,
    });
    expect(event).toEqual({
      tenantId: null,
      userId: anita.userId,
      eventType: 'SIGN_IN_CODE',
      metadata: { otp: expect.stringMatching(/^\d{6}$/), recipientPhone: `+91${ownNumber}` },
      scope: 'institute',
      resellerId: null,
    });
  });

  it('should sign in once with the right code, after a wrong one was refused', async () => {
    const { answer, event } = await request(ownNumber);
    assert(event?.metadata.otp);

    expect(await verify(answer.requestId, wrongCodeFor(event))).toEqual({
      data: undefined,
      code: 'SIGN_IN_CODE_INVALID',
    });
    const signedIn = await verify(answer.requestId, event.metadata.otp);
    expect(signedIn.code).toBeUndefined();
    expect(signedIn.data?.login?.user?.id).toBe(anita.userId);
    expect(signedIn.data?.login?.accessToken).toEqual(expect.any(String));
    expect(signedIn.data?.requiresAccountSelection).toBeNull();

    expect(await verify(answer.requestId, event.metadata.otp)).toEqual({
      data: undefined,
      code: 'SIGN_IN_CODE_INVALID',
    });
  });

  it('should refuse the right code after the guesses are used up', async () => {
    const { answer, event } = await request(ownNumber);
    assert(event?.metadata.otp);
    for (let i = 0; i < SIGN_IN_CODE_MAX_ATTEMPTS; i += 1) {
      expect((await verify(answer.requestId, wrongCodeFor(event))).code).toBe(
        'SIGN_IN_CODE_INVALID',
      );
    }

    expect(await verify(answer.requestId, event.metadata.otp)).toEqual({
      data: undefined,
      code: 'SIGN_IN_CODE_INVALID',
    });
  });

  it('should answer an unknown number like a known one and send nothing', async () => {
    const { answer, event } = await request(newNumber());

    expect(answer).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      resendAfterSeconds: 30,
      expiresInSeconds: 600,
    });
    expect(event).toBeUndefined();
    expect(await verify(answer.requestId, '123456')).toEqual({
      data: undefined,
      code: 'SIGN_IN_CODE_INVALID',
    });
  });

  it('should not open an account by a number its owner typed, a suspended one, or one with no institute', async () => {
    const { event } = await request(closedNumber);

    expect(event).toBeUndefined();
  });

  it('should make the person wait before another code, and stop at the daily limit', async () => {
    const number = newNumber();
    const ask = () =>
      gqlRequest(result.httpServer, { query: REQUEST, variables: { n: number } }).then(
        (res) => res.errors?.[0]?.extensions?.code,
      );

    expect(await ask()).toBeUndefined();
    expect(await ask()).toBe('SIGN_IN_CODE_TOO_SOON');
    for (let sent = 1; sent < SIGN_IN_CODE_MAX_PER_DAY; sent += 1) {
      await redis.del(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:wait`);
      expect(await ask()).toBeUndefined();
    }
    await redis.del(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:wait`);
    expect(await ask()).toBe('SIGN_IN_CODE_LIMIT_REACHED');
  });

  it('should refuse a text that is not a mobile number', async () => {
    const res = await gqlRequest(result.httpServer, {
      query: REQUEST,
      variables: { n: 'anita.sharma' },
    });

    expect(res.errors?.[0]?.extensions?.code).toBe('MOBILE_NUMBER_INVALID');
  });

  describe('the e-mail of the account behind the number', () => {
    /** One account, its e-mail verified. */
    const mailedNumber = newNumber();
    /** One account, its e-mail never verified. */
    const unverifiedNumber = newNumber();
    /** One account, a verified placeholder address. */
    const placeholderNumber = newNumber();
    /** Two accounts, both e-mails verified. */
    const sharedNumber = newNumber();
    let mailed: TestInstitute;
    let unverified: TestInstitute;
    let placeholder: TestInstitute;
    let sharedA: TestInstitute;
    let sharedB: TestInstitute;

    async function setEmail(account: TestInstitute, email: string, verified: boolean) {
      await withAdmin(result.db, ctx, (tx) =>
        tx
          .update(users)
          .set({ email, emailVerifiedAt: verified ? new Date() : null })
          .where(eq(users.id, account.userId)),
      );
    }

    beforeAll(async () => {
      [mailed, unverified, placeholder, sharedA, sharedB] = await Promise.all(
        Array.from({ length: 5 }, () => createTestInstitute(result.db)),
      );
      numbers.push(mailedNumber, unverifiedNumber, placeholderNumber, sharedNumber);
      await addPhone(mailed.userId, mailedNumber, SYSTEM_USER_ID, true);
      await addPhone(unverified.userId, unverifiedNumber, SYSTEM_USER_ID, true);
      await addPhone(placeholder.userId, placeholderNumber, SYSTEM_USER_ID, true);
      await addPhone(sharedA.userId, sharedNumber, SYSTEM_USER_ID, true);
      await addPhone(sharedB.userId, sharedNumber, SYSTEM_USER_ID, true);
      await setEmail(mailed, `${mailed.slug}@example.com`, true);
      await setEmail(unverified, `${unverified.slug}@example.com`, false);
      await setEmail(placeholder, `${placeholder.slug}@roviq.placeholder`, true);
      await setEmail(sharedA, `${sharedA.slug}@example.com`, true);
      await setEmail(sharedB, `${sharedB.slug}@example.com`, true);
    });

    it('should name the verified e-mail of the only account in the event, beside the number', async () => {
      const { event } = await request(mailedNumber);

      expect(event).toEqual({
        tenantId: null,
        userId: mailed.userId,
        eventType: 'SIGN_IN_CODE',
        metadata: {
          otp: expect.stringMatching(/^\d{6}$/),
          recipientPhone: `+91${mailedNumber}`,
          recipientEmail: `${mailed.slug}@example.com`,
        },
        scope: 'institute',
        resellerId: null,
      });
    });

    it('should sign in with the code the e-mail carries', async () => {
      const { answer, event } = await request(mailedNumber);
      assert(event?.metadata.otp);

      const signedIn = await verify(answer.requestId, event.metadata.otp);

      expect(signedIn.code).toBeUndefined();
      expect(signedIn.data?.login?.user?.id).toBe(mailed.userId);
    });

    it.each([
      ['an unverified e-mail', () => unverifiedNumber, () => unverified],
      ['a placeholder e-mail', () => placeholderNumber, () => placeholder],
    ])('should send the code on WhatsApp only for %s', async (_case, number, account) => {
      const { event } = await request(number());

      expect(event).toEqual({
        tenantId: null,
        userId: account().userId,
        eventType: 'SIGN_IN_CODE',
        metadata: { otp: expect.stringMatching(/^\d{6}$/), recipientPhone: `+91${number()}` },
        scope: 'institute',
        resellerId: null,
      });
    });

    it('should e-mail no account when the number opens two', async () => {
      const { event } = await request(sharedNumber);

      expect(event?.metadata).toEqual({
        otp: expect.stringMatching(/^\d{6}$/),
        recipientPhone: `+91${sharedNumber}`,
      });
    });

    it('should answer the same for a number with an e-mail, without one, and an unknown one', async () => {
      const answers = [
        (await request(mailedNumber)).answer,
        (await request(unverifiedNumber)).answer,
        (await request(newNumber())).answer,
      ];

      for (const answer of answers) {
        expect(answer).toEqual({
          requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          resendAfterSeconds: 30,
          expiresInSeconds: 600,
        });
      }
    });

    it('should count a request that is also e-mailed once against the daily limit', async () => {
      await request(mailedNumber);

      expect(await redis.get(`${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${mailedNumber}:day`)).toBe('1');
      expect(emitted).toHaveLength(1);
    });
  });

  describe('an account that still has its temporary password', () => {
    const TEMP = 'Temp-Password-1';
    const OWN = 'Own-Password-2';
    const number = newNumber();
    const PASSWORD_LOGIN =
      'mutation ($u: String!, $p: String!) { instituteLogin(username: $u, password: $p) { accessToken } }';
    const SET_PASSWORD = 'mutation ($n: String!) { setPassword(newPassword: $n) }';
    let fresh: TestInstitute;

    const passwordLogin = async (password: string) => {
      const res = await gqlRequest<{ instituteLogin: { accessToken: string } }>(result.httpServer, {
        query: PASSWORD_LOGIN,
        variables: { u: fresh.username, p: password },
      });
      return {
        token: res.data?.instituteLogin.accessToken,
        code: res.errors?.[0]?.extensions?.code,
      };
    };
    const setPassword = async (token: string, password: string) => {
      const res = await gqlRequest<{ setPassword: boolean }>(result.httpServer, {
        query: SET_PASSWORD,
        variables: { n: password },
        token,
      });
      return { done: res.data?.setPassword, code: res.errors?.[0]?.extensions?.code };
    };

    beforeAll(async () => {
      fresh = await createTestInstitute(result.db);
      numbers.push(number);
      await addPhone(fresh.userId, number, SYSTEM_USER_ID, true);
      const passwordHash = await hash(TEMP);
      await withAdmin(result.db, ctx, (tx) =>
        tx
          .update(users)
          .set({ passwordHash, mustChangePassword: true })
          .where(eq(users.id, fresh.userId)),
      );
    });

    it('should not ask a person who signed in with a code for the temporary password', async () => {
      const held = await passwordLogin(TEMP);
      assert(held.token);
      // A session opened with a password cannot set one without the current password.
      expect(await setPassword(held.token, OWN)).toEqual({
        done: undefined,
        code: 'PASSWORD_CHANGE_REQUIRED',
      });

      const { answer, event } = await request(number);
      assert(event?.metadata.otp);
      const signedIn = await verify(answer.requestId, event.metadata.otp);
      const token = signedIn.data?.login?.accessToken;
      assert(token);

      // Not held to the password change: an ordinary query answers.
      const ordinary = await gqlRequest<{ myInstitute: { id: string } }>(result.httpServer, {
        query: 'query { myInstitute { id } }',
        token,
      });
      expect(ordinary.errors).toBeUndefined();
      expect(ordinary.data?.myInstitute.id).toBe(fresh.tenantId);
      // The temporary password is gone, and so is the session it opened.
      expect(await passwordLogin(TEMP)).toEqual({ token: undefined, code: 'INVALID_CREDENTIALS' });
      const old = await gqlRequest(result.httpServer, {
        query: 'query { me { id } }',
        token: held.token,
      });
      expect(old.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

      expect(await setPassword(token, OWN)).toEqual({ done: true, code: undefined });
      const own = await passwordLogin(OWN);
      expect(own.code).toBeUndefined();
      assert(own.token);
      expect(await setPassword(own.token, 'Another-Password-3')).toEqual({
        done: undefined,
        code: 'SIGN_IN_CODE_REQUIRED',
      });
    });
  });

  describe('a number on two accounts', () => {
    async function listed() {
      const { answer, event } = await request(familyNumber);
      assert(event?.metadata.otp);
      const { data, code } = await verify(answer.requestId, event.metadata.otp);
      expect(code).toBeUndefined();
      assert(data?.selectionToken && data.accounts);
      return { selectionToken: data.selectionToken, accounts: data.accounts, login: data.login };
    }

    it('should list both accounts with their institutes and sign nobody in yet', async () => {
      const { accounts, login } = await listed();

      expect(login).toBeNull();
      expect(accounts.map((account) => account.userId).sort()).toEqual(
        [anita.userId, child.userId].sort(),
      );
      for (const account of accounts) {
        expect(account.institutes).toHaveLength(1);
        expect(typeof account.institutes[0].name.en).toBe('string');
        expect(typeof account.institutes[0].roleName.en).toBe('string');
      }
    });

    it('should sign in to the chosen account, once', async () => {
      const { selectionToken } = await listed();

      const chosen = await select(selectionToken, child.userId);
      expect(chosen.code).toBeUndefined();
      expect(chosen.data?.user.id).toBe(child.userId);
      expect(chosen.data?.accessToken).toEqual(expect.any(String));

      expect(await select(selectionToken, anita.userId)).toEqual({
        data: undefined,
        code: 'SESSION_EXPIRED',
      });
    });

    it('should refuse an account that is not on the list like a token that ran out', async () => {
      const { selectionToken } = await listed();

      const sent = await withForeignId({
        query: SELECT,
        variables: { t: selectionToken, u: stranger.userId },
      });
      const foreign = { data: sent.data ?? undefined, code: sent.errors?.[0]?.extensions?.code };
      const unknown = await select('no-such-token', stranger.userId);

      expect(foreign).toEqual({ data: undefined, code: 'SESSION_EXPIRED' });
      expect(unknown).toEqual(foreign);
      // The refused call spent the token: the listed accounts need a new code.
      expect((await select(selectionToken, anita.userId)).code).toBe('SESSION_EXPIRED');
    });
  });

  describe('a signed-in person who sets a password with a new code', () => {
    const NEW = 'Chosen-Password-4';
    const number = newNumber();
    const PASSWORD_LOGIN =
      'mutation ($u: String!, $p: String!) { instituteLogin(username: $u, password: $p) { accessToken } }';
    const REQUEST_OWN =
      'mutation { requestSetPasswordCode { requestId sentToLastDigits resendAfterSeconds expiresInSeconds } }';
    const SET_WITH_CODE =
      'mutation ($r: String!, $c: String!, $n: String!) { setPasswordWithCode(requestId: $r, code: $c, newPassword: $n) }';
    let person: TestInstitute;
    let personToken: string;
    let strangerToken: string;

    const tokenOf = (inst: TestInstitute) =>
      createInstituteToken({
        sub: inst.userId,
        tenantId: inst.tenantId,
        membershipId: inst.membershipId,
        roleId: inst.roleId,
      });

    async function requestOwn(token: string | undefined) {
      await redis.del(
        `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:wait`,
        `${REDIS_KEYS.SIGN_IN_CODE_NUMBER}+91${number}:day`,
      );
      emitted = [];
      const res = await gqlRequest<{
        requestSetPasswordCode: { requestId: string; sentToLastDigits: string };
      }>(result.httpServer, { query: REQUEST_OWN, token });
      return {
        answer: res.data?.requestSetPasswordCode,
        code: res.errors?.[0]?.extensions?.code,
        event: emitted.at(-1),
      };
    }

    async function setWithCode(token: string, requestId: string, code: string, password = NEW) {
      const res = await gqlRequest<{ setPasswordWithCode: boolean }>(result.httpServer, {
        query: SET_WITH_CODE,
        variables: { r: requestId, c: code, n: password },
        token,
      });
      return { done: res.data?.setPasswordWithCode, code: res.errors?.[0]?.extensions?.code };
    }

    async function passwordOpens(password: string) {
      const res = await gqlRequest<{ instituteLogin: { accessToken: string } }>(result.httpServer, {
        query: PASSWORD_LOGIN,
        variables: { u: person.username, p: password },
      });
      return Boolean(res.data?.instituteLogin.accessToken);
    }

    beforeAll(async () => {
      person = await createTestInstitute(result.db);
      numbers.push(number);
      await addPhone(person.userId, number, SYSTEM_USER_ID, true);
      personToken = tokenOf(person);
      strangerToken = tokenOf(stranger);
    });

    it('should refuse a request with no token', async () => {
      expect(await requestOwn(undefined)).toEqual({
        answer: undefined,
        code: 'UNAUTHENTICATED',
        event: undefined,
      });
    });

    it('should say so when no number on the account can receive a code', async () => {
      // The stranger has no number; the other typed theirs on their own profile.
      for (const inst of [stranger, selfTyped]) {
        expect(await requestOwn(tokenOf(inst))).toEqual({
          answer: undefined,
          code: 'SIGN_IN_CODE_NO_NUMBER',
          event: undefined,
        });
      }
    });

    it('should send the code to the person’s own number and name its last digits', async () => {
      const { answer, event } = await requestOwn(personToken);
      expect(answer?.sentToLastDigits).toBe(number.slice(-4));
      expect(event?.userId).toBe(person.userId);
      expect(event?.metadata.recipientPhone).toBe(`+91${number}`);
    });

    it('should not let that code sign anyone in, nor a sign-in code set a password', async () => {
      const own = await requestOwn(personToken);
      assert(own.answer && own.event?.metadata.otp);
      expect((await verify(own.answer.requestId, own.event.metadata.otp)).code).toBe(
        'SIGN_IN_CODE_INVALID',
      );

      const signIn = await request(number);
      assert(signIn.event?.metadata.otp);
      expect(
        await setWithCode(personToken, signIn.answer.requestId, signIn.event.metadata.otp),
      ).toEqual({ done: undefined, code: 'SIGN_IN_CODE_INVALID' });
      expect(await passwordOpens(NEW)).toBe(false);
    });

    it('should refuse another person who holds the request and its code', async () => {
      const own = await requestOwn(personToken);
      assert(own.answer && own.event?.metadata.otp);
      expect(
        await setWithCode(strangerToken, own.answer.requestId, own.event.metadata.otp),
      ).toEqual({ done: undefined, code: 'SIGN_IN_CODE_INVALID' });
      expect(await passwordOpens(NEW)).toBe(false);
    });

    it('should keep the code when the password fails the rules, then set it once', async () => {
      const own = await requestOwn(personToken);
      assert(own.answer && own.event?.metadata.otp);
      const { requestId } = own.answer;
      const otp = own.event.metadata.otp;

      expect(await setWithCode(personToken, requestId, wrongCodeFor(own.event))).toEqual({
        done: undefined,
        code: 'SIGN_IN_CODE_INVALID',
      });
      expect(await setWithCode(personToken, requestId, otp, 'short')).toEqual({
        done: undefined,
        code: 'VALIDATION_FAILED',
      });
      expect(await passwordOpens(NEW)).toBe(false);

      expect(await setWithCode(personToken, requestId, otp)).toEqual({
        done: true,
        code: undefined,
      });
      // Every session ended, this one included; the new password opens a new one.
      expect((await setWithCode(personToken, requestId, otp)).code).toBe('UNAUTHENTICATED');
      const opened = await gqlRequest<{ instituteLogin: { accessToken: string } }>(
        result.httpServer,
        { query: PASSWORD_LOGIN, variables: { u: person.username, p: NEW } },
      );
      const fresh = opened.data?.instituteLogin.accessToken;
      assert(fresh);
      // The code was used once.
      expect((await setWithCode(fresh, requestId, otp, 'Another-Password-5')).code).toBe(
        'SIGN_IN_CODE_INVALID',
      );
    });
  });
});
