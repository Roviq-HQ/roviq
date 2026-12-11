import { E2E_USERS, SEED } from '../../../shared/seed-fixtures';
import { gql } from './gql-client';

/**
 * Throw a clear error if a login response carried GraphQL errors or empty data,
 * instead of silently returning `accessToken: undefined` and crashing downstream.
 */
function unwrap<T>(
  res: { data?: T | null; errors?: readonly { message: string }[] },
  op: string,
): T {
  if (res.errors?.length) {
    throw new Error(`${op} failed: ${res.errors.map((e) => e.message).join(', ')}`);
  }
  if (!res.data) {
    throw new Error(`${op} returned no data`);
  }
  return res.data;
}

interface LoginAnswer {
  /** Null when the person must choose an institute first. */
  accessToken: string | null;
  refreshToken: string | null;
}

/** The token pair of a login answer; throws when the login gave none. */
function tokensOf(login: LoginAnswer, op: string): { accessToken: string; refreshToken: string } {
  const { accessToken, refreshToken } = login;
  if (!accessToken || !refreshToken) throw new Error(`${op} returned no tokens`);
  return { accessToken, refreshToken };
}

/**
 * Login as a multi-institute admin → selectInstitute → return institute-scoped token.
 *
 * The seeded admin user has both a platform_membership and institute memberships.
 * `instituteLogin` returns `requiresInstituteSelection` + `memberships` (no token);
 * `selectInstitute` then exchanges the selectionToken + chosen membershipId for
 * an institute-scoped access/refresh token pair.
 */
export async function loginAsInstituteAdmin(
  instituteIndex = 0,
): Promise<{ accessToken: string; refreshToken: string; tenantId: string }> {
  const loginData = unwrap(
    await gql<{
      instituteLogin: {
        selectionToken: string | null;
        memberships: { membershipId: string; tenantId: string }[] | null;
      };
    }>(
      `mutation InstituteLogin($username: String!, $password: String!) {
        instituteLogin(username: $username, password: $password) {
          requiresInstituteSelection
          selectionToken
          memberships { membershipId tenantId instituteName }
        }
      }`,
      {
        username: E2E_USERS.INSTITUTE_ADMIN.username,
        password: E2E_USERS.INSTITUTE_ADMIN.password,
      },
    ),
    'instituteLogin (admin)',
  );

  const selectionToken = loginData.instituteLogin.selectionToken;
  const membership = loginData.instituteLogin.memberships?.[instituteIndex];
  if (!selectionToken || !membership) {
    throw new Error(
      `instituteLogin (admin) returned no selectionToken or no membership at index ${instituteIndex}`,
    );
  }

  const selectData = unwrap(
    await gql<{ selectInstitute: LoginAnswer }>(
      `mutation SelectInstitute($selectionToken: String!, $membershipId: String!) {
        selectInstitute(selectionToken: $selectionToken, membershipId: $membershipId) {
          accessToken
          refreshToken
        }
      }`,
      { selectionToken, membershipId: membership.membershipId },
    ),
    'selectInstitute',
  );

  return {
    ...tokensOf(selectData.selectInstitute, 'selectInstitute'),
    tenantId: membership.tenantId,
  };
}

/**
 * Login as institute admin scoped to the second institute (for cross-tenant/RLS tests).
 */
export async function loginAsInstituteAdminSecondInstitute(): Promise<{
  accessToken: string;
  tenantId: string;
}> {
  const { accessToken, tenantId } = await loginAsInstituteAdmin(1);
  return { accessToken, tenantId };
}

/**
 * Login as a platform admin → returns platform-scoped access/refresh token pair.
 */
export async function loginAsPlatformAdmin(): Promise<{
  accessToken: string;
  refreshToken: string;
}> {
  const data = unwrap(
    await gql<{ adminLogin: LoginAnswer }>(
      `mutation AdminLogin($username: String!, $password: String!) {
        adminLogin(username: $username, password: $password) {
          accessToken
          refreshToken
        }
      }`,
      {
        username: E2E_USERS.PLATFORM_ADMIN.username,
        password: E2E_USERS.PLATFORM_ADMIN.password,
      },
    ),
    'adminLogin',
  );
  return tokensOf(data.adminLogin, 'adminLogin');
}

/**
 * Login as reseller → returns reseller-scoped access/refresh token pair. Defaults to the seeded
 * built-in reseller admin.
 */
export async function loginAsReseller(
  user: { username: string; password: string } = E2E_USERS.RESELLER,
): Promise<{
  accessToken: string;
  refreshToken: string;
}> {
  const data = unwrap(
    await gql<{ resellerLogin: LoginAnswer }>(
      `mutation ResellerLogin($username: String!, $password: String!) {
        resellerLogin(username: $username, password: $password) {
          accessToken
          refreshToken
        }
      }`,
      { username: user.username, password: user.password },
    ),
    'resellerLogin',
  );
  return tokensOf(data.resellerLogin, 'resellerLogin');
}

/** Login as the admin of the second reseller's institute (single-institute). */
export async function loginAsInstitute3Admin(): Promise<{ accessToken: string }> {
  const data = unwrap(
    await gql<{ instituteLogin: LoginAnswer }>(
      `mutation InstituteLogin($username: String!, $password: String!) {
        instituteLogin(username: $username, password: $password) {
          accessToken
          refreshToken
        }
      }`,
      {
        username: E2E_USERS.INSTITUTE_3_ADMIN.username,
        password: E2E_USERS.INSTITUTE_3_ADMIN.password,
      },
    ),
    'instituteLogin (institute 3 admin)',
  );
  return tokensOf(data.instituteLogin, 'instituteLogin');
}

/**
 * Login as teacher (single-institute) → returns direct accessToken.
 */
export async function loginAsTeacher(): Promise<{ accessToken: string; refreshToken: string }> {
  const data = unwrap(
    await gql<{ instituteLogin: LoginAnswer }>(
      `mutation InstituteLogin($username: String!, $password: String!) {
        instituteLogin(username: $username, password: $password) {
          accessToken
          refreshToken
        }
      }`,
      { username: E2E_USERS.TEACHER.username, password: E2E_USERS.TEACHER.password },
    ),
    'instituteLogin (teacher)',
  );
  return tokensOf(data.instituteLogin, 'instituteLogin');
}

/**
 * Login as student (single-institute) → returns direct accessToken.
 */
export async function loginAsStudent(): Promise<{
  accessToken: string;
  refreshToken: string;
  userId: string;
}> {
  const data = unwrap(
    await gql<{ instituteLogin: LoginAnswer & { user: { id: string } } }>(
      `mutation InstituteLogin($username: String!, $password: String!) {
        instituteLogin(username: $username, password: $password) {
          accessToken
          refreshToken
          user { id }
        }
      }`,
      { username: E2E_USERS.STUDENT.username, password: E2E_USERS.STUDENT.password },
    ),
    'instituteLogin (student)',
  );
  return {
    ...tokensOf(data.instituteLogin, 'instituteLogin'),
    userId: data.instituteLogin.user.id,
  };
}

/**
 * Login as guardian (single-institute) → returns direct accessToken + the
 * seeded membershipId (needed by consent mutations that resolve the
 * guardian profile from the caller's membership).
 *
 * Enables consent E2E tests (grantConsent, withdrawConsent, myConsentStatus)
 * and guardian-scoped profile queries (myChildren, sibling discovery). The
 * caller's membership resolves to a guardian profile; without this helper,
 * tests that call consent mutations get ForbiddenException because admin /
 * teacher / student memberships do not carry a guardian profile.
 *
 * `membershipId` is read from SEED rather than fetched: `instituteLogin`
 * only exposes `memberships[]` on the multi-institute path, and guardian1
 * is single-institute — the seeded value is the single source of truth.
 */
export async function loginAsGuardian(): Promise<{
  accessToken: string;
  refreshToken: string;
  userId: string;
  membershipId: string;
}> {
  const data = unwrap(
    await gql<{ instituteLogin: LoginAnswer & { user: { id: string } } }>(
      `mutation InstituteLogin($username: String!, $password: String!) {
        instituteLogin(username: $username, password: $password) {
          accessToken
          refreshToken
          user { id }
        }
      }`,
      { username: E2E_USERS.GUARDIAN.username, password: E2E_USERS.GUARDIAN.password },
    ),
    'instituteLogin (guardian)',
  );
  return {
    ...tokensOf(data.instituteLogin, 'instituteLogin'),
    userId: data.instituteLogin.user.id,
    membershipId: SEED.GUARDIAN_USER.membershipId,
  };
}

/** Login with the credentials of a person who is in one institute only. */
export async function loginSingleInstitute(
  credentials: { username: string; password: string },
  label: string,
): Promise<{ accessToken: string; refreshToken: string; userId: string }> {
  const data = unwrap(
    await gql<{ instituteLogin: LoginAnswer & { user: { id: string } } }>(
      `mutation InstituteLogin($username: String!, $password: String!) {
        instituteLogin(username: $username, password: $password) {
          accessToken
          refreshToken
          user { id }
        }
      }`,
      { username: credentials.username, password: credentials.password },
    ),
    `instituteLogin (${label})`,
  );
  return {
    ...tokensOf(data.instituteLogin, 'instituteLogin'),
    userId: data.instituteLogin.user.id,
  };
}

/** subjectteacher1: a `subject_teacher` (not a class teacher) with timetable periods. */
export async function loginAsSubjectTeacher(): Promise<{
  accessToken: string;
  refreshToken: string;
  userId: string;
  membershipId: string;
}> {
  const tokens = await loginSingleInstitute(E2E_USERS.SUBJECT_TEACHER, 'subject teacher');
  return { ...tokens, membershipId: SEED.SUBJECT_TEACHER_USER.membershipId };
}

/** guardian4: linked to two children (student6 + student7). */
export async function loginAsMultiChildGuardian(): Promise<{
  accessToken: string;
  refreshToken: string;
  userId: string;
  membershipId: string;
}> {
  const tokens = await loginSingleInstitute(E2E_USERS.MULTI_CHILD_GUARDIAN, 'multi-child guardian');
  return { ...tokens, membershipId: SEED.MULTI_CHILD_GUARDIAN_USER.membershipId };
}
