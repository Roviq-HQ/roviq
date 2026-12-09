/**
 * What a signed-in person can switch to, the membership `me` names, and the device name a
 * session keeps, through the real operations and tables.
 */
import { institutes, memberships, mkAdminCtx, refreshTokens, withAdmin } from '@roviq/database';
import {
  cleanupTestInstitute,
  createInstituteToken,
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
const MY_MEMBERSHIPS = 'query { myMemberships { membershipId tenantId roleId instituteSlug } }';
const ME = 'query { me { id membershipId } }';
const LOGIN =
  'mutation ($u: String!, $p: String!) { instituteLogin(username: $u, password: $p) { refreshToken } }';
const REFRESH = 'mutation ($t: String!) { refreshToken(token: $t) { refreshToken } }';
const MY_SESSIONS =
  'query ($t: String!) { mySessions(currentRefreshToken: $t) { deviceInfo isCurrent } }';
const ctx = mkAdminCtx('test:my-memberships');

describe('Own memberships and session device name (integration)', () => {
  let result: IntegrationAppResult;
  /** The person, and the institute they sign in to. */
  let home: TestInstitute;
  let second: TestInstitute;
  let suspendedThere: TestInstitute;
  let closed: TestInstitute;
  /** A person with one membership: sign-in answers with a session at once. */
  let single: TestInstitute;
  let singleToken: string;
  let token: string;
  let secondMembershipId: string;

  async function join(inst: TestInstitute, status: 'ACTIVE' | 'SUSPENDED'): Promise<string> {
    const [row] = await withAdmin(result.db, ctx, (tx) =>
      tx
        .insert(memberships)
        .values({
          userId: home.userId,
          roleId: inst.roleId,
          tenantId: inst.tenantId,
          status,
          abilities: [],
          createdBy: home.userId,
          updatedBy: home.userId,
        })
        .returning({ id: memberships.id }),
    );
    return row.id;
  }

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    home = await createTestInstitute(result.db);
    single = await createTestInstitute(result.db, { password: PASSWORD });
    singleToken = createInstituteToken({
      sub: single.userId,
      tenantId: single.tenantId,
      membershipId: single.membershipId,
      roleId: single.roleId,
    });
    second = await createTestInstitute(result.db);
    suspendedThere = await createTestInstitute(result.db);
    closed = await createTestInstitute(result.db);
    secondMembershipId = await join(second, 'ACTIVE');
    await join(suspendedThere, 'SUSPENDED');
    await join(closed, 'ACTIVE');
    await withAdmin(result.db, ctx, (tx) =>
      tx.update(institutes).set({ status: 'SUSPENDED' }).where(eq(institutes.id, closed.tenantId)),
    );
    token = createInstituteToken({
      sub: home.userId,
      tenantId: home.tenantId,
      membershipId: home.membershipId,
      roleId: home.roleId,
    });
  });

  afterAll(async () => {
    if (result && home) {
      await withAdmin(result.db, ctx, async (tx) => {
        await tx.delete(refreshTokens).where(eq(refreshTokens.userId, single.userId));
        await tx.delete(memberships).where(eq(memberships.userId, home.userId));
      });
      for (const inst of [closed, suspendedThere, second, single]) {
        await cleanupTestInstitute(result.db, inst);
      }
    }
    await result?.close();
  });

  it('should list the active memberships in active institutes, and no one else’s', async () => {
    const res = await gqlRequest<{ myMemberships: unknown[] }>(result.httpServer, {
      query: MY_MEMBERSHIPS,
      token,
    });
    expect(res.errors).toBeUndefined();
    expect(res.data?.myMemberships).toEqual([
      {
        membershipId: home.membershipId,
        tenantId: home.tenantId,
        roleId: home.roleId,
        instituteSlug: home.slug,
      },
      {
        membershipId: secondMembershipId,
        tenantId: second.tenantId,
        roleId: second.roleId,
        instituteSlug: second.slug,
      },
    ]);
  });

  it('should refuse a request with no token', async () => {
    const res = await gqlRequest(result.httpServer, { query: MY_MEMBERSHIPS });
    expect(res.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
  });

  it('should name the membership of the token in me', async () => {
    const res = await gqlRequest<{ me: unknown }>(result.httpServer, { query: ME, token });
    expect(res.data?.me).toEqual({ id: home.userId, membershipId: home.membershipId });
  });

  it('should keep the device name of the sign-in, then of the refresh, on the session', async () => {
    const deviceOf = async (refreshToken: string) => {
      const res = await gqlRequest<{
        mySessions: { deviceInfo: string | null; isCurrent: boolean }[];
      }>(result.httpServer, {
        query: MY_SESSIONS,
        variables: { t: refreshToken },
        token: singleToken,
      });
      return res.data?.mySessions.filter((s) => s.isCurrent).map((s) => s.deviceInfo);
    };

    const login = await gqlRequest<{ instituteLogin: { refreshToken: string } }>(
      result.httpServer,
      {
        query: LOGIN,
        variables: { u: single.username, p: PASSWORD },
        headers: { 'x-roviq-device': '  Pixel 7, Android 14  ' },
      },
    );
    const first = login.data?.instituteLogin.refreshToken ?? '';
    expect(await deviceOf(first)).toEqual(['Pixel 7, Android 14']);

    const refreshed = await gqlRequest<{ refreshToken: { refreshToken: string } }>(
      result.httpServer,
      {
        query: REFRESH,
        variables: { t: first },
        headers: { 'x-roviq-device': 'Pixel 7, Android 15' },
      },
    );
    const next = refreshed.data?.refreshToken.refreshToken ?? '';
    expect(await deviceOf(next)).toEqual(['Pixel 7, Android 15']);
  });

  it('should leave the device name empty for a client that sends none', async () => {
    const login = await gqlRequest<{ instituteLogin: { refreshToken: string } }>(
      result.httpServer,
      { query: LOGIN, variables: { u: single.username, p: PASSWORD } },
    );
    const res = await gqlRequest<{
      mySessions: { deviceInfo: string | null; isCurrent: boolean }[];
    }>(result.httpServer, {
      query: MY_SESSIONS,
      variables: { t: login.data?.instituteLogin.refreshToken ?? '' },
      token: singleToken,
    });
    expect(res.data?.mySessions.filter((s) => s.isCurrent)).toEqual([
      { deviceInfo: null, isCurrent: true },
    ]);
  });
});
