/**
 * `pnpm review:create` (#672): the demo institute and teacher an app store reviewer signs in to.
 * The teacher signs in with the generated password, is not asked to change it, and the three
 * teacher screens of the mobile app have rows; the password reaches no log line, standard output
 * or standard error; a second run changes nothing; a rotated password ends the old one; and
 * another institute sees none of the demo institute's rows.
 *
 * Each run uses its own slug and code: the test database keeps rows between runs.
 */
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import {
  attendanceSessionsLive,
  institutesLive,
  mkAdminCtx,
  mkInstituteCtx,
  studentProfilesLive,
  timetablesLive,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { type ReviewInstituteKey, runReviewAccount } from '@roviq/database/seed';
import { createListedLogger, requestLoggerParams } from '@roviq/telemetry';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
} from '@roviq/testing/integration';
import { count, eq } from 'drizzle-orm';
import { Logger, PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../app/app.module.ts';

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
const ACTIVE_YEAR = /* GraphQL */ `
  query {
    activeAcademicYear {
      id
    }
  }
`;
const TEACHING_DAY = /* GraphQL */ `
  query ($date: String!) {
    myTeachingDay(date: $date) {
      kind
      sectionId
      subjectId
    }
  }
`;
const ATTENDANCE_SECTIONS = /* GraphQL */ `
  query ($academicYearId: ID!) {
    attendanceSections(academicYearId: $academicYearId) {
      id
    }
  }
`;
const MARKS_TASKS = /* GraphQL */ `
  query {
    myMarksEntryTasks {
      examScheduleId
      enteredCount
    }
  }
`;

/** A fixed mid-term day (a Wednesday), so nothing depends on the day the spec runs. */
const REVIEW_DAY = '2026-11-18';

function tokenClaims(token: string): Record<string, unknown> {
  const [, payload] = token.split('.');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('review:create demo institute and teacher (#672)', () => {
  let result: IntegrationAppResult;
  let dir: string;
  let passwordFile: string;
  const suffix = randomUUID().slice(0, 8);
  const key: ReviewInstituteKey = { slug: `demo-review-${suffix}`, code: `DRV-${suffix}` };
  const username = `reviewer.${suffix}`;
  const logLines: string[] = [];
  const output: string[] = [];
  const passwords: string[] = [];

  beforeAll(async () => {
    const stream = new Writable({
      write(chunk, _encoding, done) {
        logLines.push(String(chunk));
        done();
      },
    });
    result = await createIntegrationApp({
      modules: [AppModule],
      overrides: [
        {
          provide: PARAMS_PROVIDER_TOKEN,
          useValue: requestLoggerParams(createListedLogger({ level: 'trace' }, stream), false),
        },
      ],
    });
    result.app.useLogger(result.app.get(Logger));
    dir = await mkdtemp(join(tmpdir(), 'review-account-'));
    passwordFile = join(dir, 'teacher-password');
  });

  afterAll(async () => {
    await result?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  /** Runs the command with standard output and standard error captured. */
  async function run(rotate: boolean): Promise<string> {
    const capture = (chunk: string | Uint8Array) => {
      output.push(String(chunk));
      return true;
    };
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(capture);
    try {
      const message = await runReviewAccount({
        db: result.db,
        institute: key,
        username,
        passwordFile,
        rotate,
        today: REVIEW_DAY,
      });
      output.push(message);
      return message;
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  }

  async function readPassword(): Promise<string> {
    const password = (await readFile(passwordFile, 'utf8')).trim();
    passwords.push(password);
    return password;
  }

  function login(password: string) {
    return gqlRequest<{ instituteLogin: { accessToken: string; user: { tenantId: string } } }>(
      result.httpServer,
      { query: LOGIN, variables: { username, password } },
    );
  }

  async function demoInstituteId(): Promise<string> {
    const [row] = await withAdmin(result.db, mkAdminCtx('test:review-account'), (tx) =>
      tx
        .select({ id: institutesLive.id })
        .from(institutesLive)
        .where(eq(institutesLive.slug, key.slug)),
    );
    assert(row);
    return row.id;
  }

  it('should let the teacher sign in, unasked to change the password, with rows on every screen', async () => {
    const message = await run(false);
    expect(message).toContain('Created the demo institute');

    expect((await stat(passwordFile)).mode & 0o777).toBe(0o600);
    const password = await readPassword();
    expect(password).toMatch(/^[A-Za-z0-9_-]{32}$/);

    const signIn = await login(password);
    expect(signIn.errors).toBeUndefined();
    const token = signIn.data?.instituteLogin.accessToken;
    assert(token);
    expect(signIn.data?.instituteLogin.user.tenantId).toBe(await demoInstituteId());
    expect(tokenClaims(token).mustChangePassword ?? false).toBe(false);

    const year = await gqlRequest<{ activeAcademicYear: { id: string } }>(result.httpServer, {
      query: ACTIVE_YEAR,
      token,
    });
    const academicYearId = year.data?.activeAcademicYear.id;
    assert(academicYearId);

    const day = await gqlRequest<{ myTeachingDay: { kind: string; sectionId: string | null }[] }>(
      result.httpServer,
      { query: TEACHING_DAY, variables: { date: REVIEW_DAY }, token },
    );
    expect(day.errors).toBeUndefined();
    expect(day.data?.myTeachingDay.filter((slot) => slot.kind === 'PERIOD')).toHaveLength(6);
    expect(day.data?.myTeachingDay.filter((slot) => slot.kind === 'BREAK')).toHaveLength(1);

    const sections = await gqlRequest<{ attendanceSections: { id: string }[] }>(result.httpServer, {
      query: ATTENDANCE_SECTIONS,
      variables: { academicYearId },
      token,
    });
    expect(sections.errors).toBeUndefined();
    expect(sections.data?.attendanceSections).toHaveLength(4);

    const tasks = await gqlRequest<{
      myMarksEntryTasks: { examScheduleId: string; enteredCount: number }[];
    }>(result.httpServer, { query: MARKS_TASKS, token });
    expect(tasks.errors).toBeUndefined();
    expect(tasks.data?.myMarksEntryTasks).toHaveLength(4);
    expect(tasks.data?.myMarksEntryTasks.map((task) => task.enteredCount).sort()).toEqual([
      0, 0, 0, 5,
    ]);

    const tenantId = await demoInstituteId();
    const sessions = await withTenant(
      result.db,
      mkInstituteCtx(tenantId, 'test:review-account'),
      (tx) => tx.select({ n: count() }).from(attendanceSessionsLive),
    );
    expect(sessions[0].n).toBeGreaterThan(0);
  });

  it('should change nothing on a second run and leave the password file as it was', async () => {
    const before = await readFile(passwordFile, 'utf8');
    const message = await run(false);

    expect(message).toContain('already exists; nothing changed');
    expect(await readFile(passwordFile, 'utf8')).toBe(before);
    const [{ n }] = await withAdmin(result.db, mkAdminCtx('test:review-account'), (tx) =>
      tx.select({ n: count() }).from(institutesLive).where(eq(institutesLive.slug, key.slug)),
    );
    expect(n).toBe(1);
    expect((await login(before.trim())).errors).toBeUndefined();
  });

  it('should refuse, not report as existing, a new demo institute whose code another holds', async () => {
    const file = join(dir, 'clash-password');
    const clash = runReviewAccount({
      db: result.db,
      institute: { slug: `demo-review-clash-${suffix}`, code: key.code },
      username: `reviewer.clash.${suffix}`,
      passwordFile: file,
      rotate: false,
      today: REVIEW_DAY,
    });

    await expect(clash).rejects.toThrow(`Another institute holds the code "${key.code}"`);
    await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('should refuse the old password after --rotate-password and accept the new one', async () => {
    const old = (await readFile(passwordFile, 'utf8')).trim();
    const message = await run(true);
    expect(message).toContain('earlier sessions are ended');

    expect((await stat(passwordFile)).mode & 0o777).toBe(0o600);
    const fresh = await readPassword();
    expect(fresh).not.toBe(old);
    expect((await login(old)).errors?.[0]?.extensions?.code).toBe('INVALID_CREDENTIALS');
    expect((await login(fresh)).errors).toBeUndefined();
  });

  it('should write no password to a log line, standard output or standard error', () => {
    expect(passwords.length).toBeGreaterThanOrEqual(2);
    const written = [...logLines, ...output].join('\n');
    for (const password of passwords) expect(written).not.toContain(password);
  });

  it("should show another institute none of the demo institute's rows", async () => {
    const tenantId = await demoInstituteId();
    const other = await createTestInstitute(result.db);
    const visible = await withTenant(
      result.db,
      mkInstituteCtx(other.tenantId, 'test:review-account'),
      async (tx) => ({
        students: await tx
          .select({ n: count() })
          .from(studentProfilesLive)
          .where(eq(studentProfilesLive.tenantId, tenantId)),
        timetables: await tx
          .select({ n: count() })
          .from(timetablesLive)
          .where(eq(timetablesLive.tenantId, tenantId)),
      }),
    );
    expect(visible.students[0].n).toBe(0);
    expect(visible.timetables[0].n).toBe(0);

    const demoYear = await withTenant(
      result.db,
      mkInstituteCtx(tenantId, 'test:review-account'),
      (tx) => tx.select({ id: timetablesLive.academicYearId }).from(timetablesLive).limit(1),
    );
    const token = createInstituteToken({
      sub: other.userId,
      tenantId: other.tenantId,
      membershipId: other.membershipId,
      roleId: other.roleId,
    });
    const sections = await gqlRequest<{ attendanceSections: { id: string }[] }>(result.httpServer, {
      query: ATTENDANCE_SECTIONS,
      variables: { academicYearId: demoYear[0].id },
      token,
    });
    expect(sections.errors).toBeUndefined();
    expect(sections.data?.attendanceSections).toEqual([]);
  });
});
