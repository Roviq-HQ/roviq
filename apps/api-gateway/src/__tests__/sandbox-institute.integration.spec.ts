/**
 * `pnpm sandbox:create` (#698): the sandbox institute, a test institute (`is_demo`) with one
 * sign-in account per default role, two standards of two sections, ten families per section and
 * an active timetable. Its accounts sign in with the one generated password; a second run
 * changes nothing; --reset deletes the sandbox and the people it made up and builds a new one
 * for the same accounts, touching no other institute; it refuses an institute that is not the
 * sandbox.
 *
 * Each run uses its own slug, code and username prefix: the test database keeps rows between runs.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DefaultRoles } from '@roviq/common-types';
import {
  type DrizzleDB,
  guardianProfilesLive,
  institutes,
  institutesLive,
  memberships,
  membershipsLive,
  mkAdminCtx,
  phoneNumbersLive,
  sectionsLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  timetablesLive,
  users,
  usersLive,
  withAdmin,
} from '@roviq/database';
import {
  runSandboxCreate,
  runSandboxReset,
  SandboxInstituteError,
  type SandboxInstituteKey,
  sandboxUsernames,
} from '@roviq/database/seed';
import {
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app/app.module.ts';

const ORIGIN = 'test:sandbox-institute';
const LOGIN = /* GraphQL */ `
  mutation ($username: String!, $password: String!) {
    instituteLogin(username: $username, password: $password) {
      accessToken
      user {
        tenantId
      }
    }
  }
`;
/** A fixed day, so nothing depends on the day the spec runs. */
const TODAY = '2026-11-18';

describe('sandbox:create (#698)', () => {
  let result: IntegrationAppResult;
  let dir: string;
  let passwordFile: string;
  let other: TestInstitute;
  const suffix = randomUUID().slice(0, 8);
  const key: SandboxInstituteKey = {
    slug: `sandbox-${suffix}`,
    code: `SBX-${suffix}`,
    usernamePrefix: `sbx-${suffix}`,
  };
  const teacher = `sbx-${suffix}-class-teacher`;
  const admin = `sbx-${suffix}-institute-admin`;

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  function login(username: string, password: string) {
    return gqlRequest<{ instituteLogin: { accessToken: string; user: { tenantId: string } } }>(
      result.httpServer,
      { query: LOGIN, variables: { username, password } },
    );
  }

  async function sandboxId(): Promise<string> {
    const [row] = await asAdmin((tx) =>
      tx
        .select({ id: institutesLive.id })
        .from(institutesLive)
        .where(eq(institutesLive.slug, key.slug)),
    );
    assert(row);
    return row.id;
  }

  /** What the sandbox holds, read as the platform. */
  async function contents(tenantId: string) {
    return asAdmin(async (tx) => {
      const [members] = await tx
        .select({ n: count() })
        .from(membershipsLive)
        .where(eq(membershipsLive.tenantId, tenantId));
      const [sections] = await tx
        .select({ n: count() })
        .from(sectionsLive)
        .where(eq(sectionsLive.tenantId, tenantId));
      const [students] = await tx
        .select({ n: count() })
        .from(studentProfilesLive)
        .where(eq(studentProfilesLive.tenantId, tenantId));
      const [guardians] = await tx
        .select({ n: count() })
        .from(guardianProfilesLive)
        .where(eq(guardianProfilesLive.tenantId, tenantId));
      const [links] = await tx
        .select({ n: count() })
        .from(studentGuardianLinksLive)
        .where(eq(studentGuardianLinksLive.tenantId, tenantId));
      const timetables = await tx
        .select({ status: timetablesLive.status })
        .from(timetablesLive)
        .where(eq(timetablesLive.tenantId, tenantId));
      return {
        members: members.n,
        sections: sections.n,
        students: students.n,
        guardians: guardians.n,
        links: links.n,
        timetables: timetables.map((t) => t.status),
      };
    });
  }

  /** The other institute's members and accounts, to prove a run leaves them alone. */
  async function otherRows() {
    return asAdmin(async (tx) => ({
      memberships: await tx
        .select({ id: memberships.id, deletedAt: memberships.deletedAt })
        .from(memberships)
        .where(eq(memberships.tenantId, other.tenantId)),
      institute: await tx
        .select({ slug: institutes.slug, deletedAt: institutes.deletedAt })
        .from(institutes)
        .where(eq(institutes.id, other.tenantId)),
      users: await tx
        .select({ id: users.id, deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.originTenantId, other.tenantId)),
    }));
  }

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    other = await createTestInstitute(result.db);
    dir = await mkdtemp(join(tmpdir(), 'sandbox-institute-'));
    passwordFile = join(dir, 'sandbox-password');
  });

  afterAll(async () => {
    await result?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('should create the sandbox as a test institute with an account per role that signs in', async () => {
    const before = await otherRows();

    const message = await runSandboxCreate({
      db: result.db,
      institute: key,
      today: TODAY,
      password: { kind: 'file', path: passwordFile },
    });

    const password = (await readFile(passwordFile, 'utf8')).trim();
    expect(password).toMatch(/^[\w-]{32}$/);
    expect(message).not.toContain(password);
    expect((await stat(passwordFile)).mode & 0o777).toBe(0o600);

    const tenantId = await sandboxId();
    const [row] = await asAdmin((tx) =>
      tx
        .select({
          isDemo: institutesLive.isDemo,
          code: institutesLive.code,
          status: institutesLive.status,
          name: institutesLive.name,
        })
        .from(institutesLive)
        .where(eq(institutesLive.id, tenantId)),
    );
    expect(row).toEqual({
      isDemo: true,
      code: key.code,
      status: 'ACTIVE',
      name: { en: 'Sandbox Institute', hi: 'सैंडबॉक्स इंस्टीट्यूट' },
    });

    const roles = new Set(Object.values(DefaultRoles));
    const accounts = sandboxUsernames(key);
    expect(accounts).toHaveLength(roles.size);
    const [held] = await asAdmin((tx) =>
      tx
        .select({ n: count() })
        .from(membershipsLive)
        .innerJoin(usersLive, eq(usersLive.id, membershipsLive.userId))
        .where(and(eq(membershipsLive.tenantId, tenantId), inArray(usersLive.username, accounts))),
    );
    expect(held.n).toBe(roles.size);

    // 22 sign-in accounts, 39 more students and 39 more guardians.
    expect(await contents(tenantId)).toEqual({
      members: roles.size + 78,
      sections: 4,
      students: 40,
      guardians: 40,
      links: 40,
      timetables: ['ACTIVE'],
    });
    const [phones] = await asAdmin((tx) =>
      tx
        .select({ n: count() })
        .from(phoneNumbersLive)
        .innerJoin(guardianProfilesLive, eq(guardianProfilesLive.userId, phoneNumbersLive.userId))
        .where(eq(guardianProfilesLive.tenantId, tenantId)),
    );
    expect(phones.n).toBe(40);

    for (const username of [teacher, admin]) {
      const signIn = await login(username, password);
      expect(signIn.errors).toBeUndefined();
      expect(signIn.data?.instituteLogin.user.tenantId).toBe(tenantId);
    }
    expect(await otherRows()).toEqual(before);
  });

  it('should change nothing on a second run and leave a new password file unwritten', async () => {
    const tenantId = await sandboxId();
    const before = await contents(tenantId);
    const second = join(dir, 'second-password');

    const message = await runSandboxCreate({
      db: result.db,
      institute: key,
      today: TODAY,
      password: { kind: 'file', path: second },
    });

    expect(message).toContain('already exists; nothing changed');
    await expect(stat(second)).rejects.toThrow();
    expect(await sandboxId()).toBe(tenantId);
    expect(await contents(tenantId)).toEqual(before);
  });

  it('should refuse a reset of an institute that is not the sandbox and change nothing', async () => {
    const before = await otherRows();
    const [plain] = await asAdmin((tx) =>
      tx
        .select({ slug: institutes.slug, code: institutes.code })
        .from(institutes)
        .where(eq(institutes.id, other.tenantId)),
    );

    await expect(
      runSandboxReset({
        db: result.db,
        institute: {
          slug: plain.slug,
          code: plain.code ?? 'none',
          usernamePrefix: key.usernamePrefix,
        },
        today: TODAY,
      }),
    ).rejects.toBeInstanceOf(SandboxInstituteError);
    expect(await otherRows()).toEqual(before);
  });

  it('should rebuild only the sandbox on reset, keeping the accounts and their password', async () => {
    const before = await otherRows();
    const oldId = await sandboxId();
    const password = (await readFile(passwordFile, 'utf8')).trim();
    const accountIds = await asAdmin((tx) =>
      tx
        .select({ id: usersLive.id, username: usersLive.username })
        .from(usersLive)
        .where(inArray(usersLive.username, sandboxUsernames(key)))
        .orderBy(usersLive.username),
    );
    const madeUp = await asAdmin((tx) =>
      tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.originTenantId, oldId), isNull(users.deletedAt))),
    );

    await runSandboxReset({ db: result.db, institute: key, today: TODAY });

    const newId = await sandboxId();
    expect(newId).not.toBe(oldId);
    const [retired] = await asAdmin((tx) =>
      tx
        .select({ slug: institutes.slug, deletedAt: institutes.deletedAt })
        .from(institutes)
        .where(eq(institutes.id, oldId)),
    );
    expect(retired.slug).toBe(`${key.slug}-retired-${oldId.slice(-12)}`);
    expect(retired.deletedAt).not.toBeNull();
    const [liveOld] = await asAdmin((tx) =>
      tx.select({ n: count() }).from(membershipsLive).where(eq(membershipsLive.tenantId, oldId)),
    );
    expect(liveOld.n).toBe(0);

    // The people the old sandbox made up are deleted; its sign-in accounts are not.
    const kept = new Set(accountIds.map((a) => a.id));
    const deletedPeople = await asAdmin((tx) =>
      tx
        .select({ id: users.id, deletedAt: users.deletedAt })
        .from(users)
        .where(
          inArray(
            users.id,
            madeUp.map((u) => u.id),
          ),
        ),
    );
    for (const person of deletedPeople) {
      expect(person.deletedAt === null).toBe(kept.has(person.id));
    }
    expect(deletedPeople.filter((p) => p.deletedAt !== null)).toHaveLength(78);

    expect(
      await asAdmin((tx) =>
        tx
          .select({ id: usersLive.id, username: usersLive.username })
          .from(usersLive)
          .where(inArray(usersLive.username, sandboxUsernames(key)))
          .orderBy(usersLive.username),
      ),
    ).toEqual(accountIds);
    expect((await contents(newId)).students).toBe(40);
    const signIn = await login(teacher, password);
    expect(signIn.data?.instituteLogin.user.tenantId).toBe(newId);
    expect(await otherRows()).toEqual(before);
  });

  it('should show the password once on a terminal when no file is given', async () => {
    const terminalKey: SandboxInstituteKey = {
      slug: `sandbox-t-${suffix}`,
      code: `SBT-${suffix}`,
      usernamePrefix: `sbt-${suffix}`,
    };
    const shown: string[] = [];

    const message = await runSandboxCreate({
      db: result.db,
      institute: terminalKey,
      today: TODAY,
      password: { kind: 'terminal', write: (text) => shown.push(text) },
    });

    expect(shown).toHaveLength(1);
    const password = shown[0].trim().split(' ').at(-1);
    assert(password);
    expect(message).not.toContain(password);
    const signIn = await login(`sbt-${suffix}-principal`, password);
    expect(signIn.errors).toBeUndefined();
  });
});
