/**
 * Password sign-in with an email or a mobile number in place of the Roviq ID, through the real
 * mutation and the real tables. A number is on two accounts here: the password picks one.
 */
import { randomInt } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { mkAdminCtx, phoneNumbers, SYSTEM_USER_ID, users, withAdmin } from '@roviq/database';
import {
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../app/app.module.ts';

const PASSWORD = 'Anita-Password-1';
const SIBLING_PASSWORD = 'Sibling-Password-2';
const LOGIN =
  'mutation ($u: String!, $p: String!) { instituteLogin(username: $u, password: $p) { accessToken user { id } } }';
const ctx = mkAdminCtx('test:sign-in-identifier');

describe('Sign-in by email or mobile number (integration)', () => {
  let result: IntegrationAppResult;
  let anita: TestInstitute;
  let sibling: TestInstitute;
  let gone: TestInstitute;
  const number = `9${randomInt(0, 1_000_000_000).toString().padStart(9, '0')}`;
  let anitaPhoneId: string;

  async function signIn(typed: string, password: string) {
    const res = await gqlRequest<{ instituteLogin: { accessToken: string; user: { id: string } } }>(
      result.httpServer,
      { query: LOGIN, variables: { u: typed, p: password } },
    );
    return {
      userId: res.data?.instituteLogin?.user.id,
      hasToken: Boolean(res.data?.instituteLogin?.accessToken),
      code: res.errors?.[0]?.extensions?.code,
    };
  }

  async function addPhone(userId: string): Promise<string> {
    const [row] = await withAdmin(result.db, ctx, (tx) =>
      tx
        .insert(phoneNumbers)
        .values({
          userId,
          countryCode: '+91',
          number,
          isPrimary: true,
          createdBy: SYSTEM_USER_ID,
          updatedBy: SYSTEM_USER_ID,
        })
        .returning({ id: phoneNumbers.id }),
    );
    return row.id;
  }

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    anita = await createTestInstitute(result.db);
    sibling = await createTestInstitute(result.db);
    gone = await createTestInstitute(result.db);
    const passwordHash = await hash(PASSWORD);
    const siblingHash = await hash(SIBLING_PASSWORD);
    await withAdmin(result.db, ctx, async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, anita.userId));
      await tx.update(users).set({ passwordHash: siblingHash }).where(eq(users.id, sibling.userId));
      await tx
        .update(users)
        .set({ passwordHash, deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(users.id, gone.userId));
    });
    anitaPhoneId = await addPhone(anita.userId);
    await addPhone(sibling.userId);
  });

  afterAll(async () => {
    await withAdmin(result.db, ctx, (tx) =>
      tx.delete(phoneNumbers).where(eq(phoneNumbers.number, number)),
    );
    await result?.close();
  });

  it('should sign in with the email, typed in another case', async () => {
    const answer = await signIn(`${anita.username}@TEST.local`.toUpperCase(), PASSWORD);
    expect(answer).toEqual({ userId: anita.userId, hasToken: true, code: undefined });
  });

  it('should sign in with the mobile number to the account whose password was typed', async () => {
    expect(await signIn(`+91 ${number}`, PASSWORD)).toEqual({
      userId: anita.userId,
      hasToken: true,
      code: undefined,
    });
    expect(await signIn(`0${number}`, SIBLING_PASSWORD)).toEqual({
      userId: sibling.userId,
      hasToken: true,
      code: undefined,
    });
  });

  it('should refuse a wrong password with the mobile number', async () => {
    expect(await signIn(number, 'Wrong-Password-9')).toEqual({
      userId: undefined,
      hasToken: false,
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('should not find a deleted account by its email', async () => {
    expect(await signIn(`${gone.username}@test.local`, PASSWORD)).toEqual({
      userId: undefined,
      hasToken: false,
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('should not find an account by a number that was removed from it', async () => {
    await withAdmin(result.db, ctx, (tx) =>
      tx
        .update(phoneNumbers)
        .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(phoneNumbers.id, anitaPhoneId)),
    );
    expect(await signIn(number, PASSWORD)).toEqual({
      userId: undefined,
      hasToken: false,
      code: 'INVALID_CREDENTIALS',
    });
  });
});
