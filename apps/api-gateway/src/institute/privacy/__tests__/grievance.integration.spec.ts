/**
 * ROV-172: a member raises a concern about personal data, the staff who hold the ability answer
 * it, and the institute names whom to contact.
 */
import { randomUUID } from 'node:crypto';
import { AuditEmitter } from '@roviq/audit';
import {
  AcademicStatus,
  AdmissionType,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  ErrorCode,
  GRIEVANCE_OPEN_LIMIT,
  SocialCategory,
} from '@roviq/common-types';
import {
  type DrizzleDB,
  grievances,
  guardianProfiles,
  impersonationSessions,
  instituteConfigs,
  memberships,
  mkAdminCtx,
  roles,
  SYSTEM_USER_ID,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  userProfiles,
  users,
  withAdmin,
} from '@roviq/database';
import {
  createImpersonationToken,
  createInstituteToken,
  createIntegrationApp,
  createPlatformToken,
  createTestGrievance,
  createTestInstitute,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const TEXT = 'Please correct the date of birth in the record.';
const DAY_MS = 24 * 60 * 60 * 1000;

const PERSON = '{ firstName lastName admissionNumber }';
const BASE = `id grievanceNumber category description status raisedAt dueAt overdue response resolvedAt student ${PERSON}`;
const MINE = `${BASE} studentNoLongerLinked`;
const STAFF = `${BASE} raisedBy ${PERSON} resolvedBy ${PERSON}`;

const RAISE = /* GraphQL */ `
  mutation Raise($input: RaiseGrievanceInput!) { raiseGrievance(input: $input) { ${MINE} } }
`;
const MY = /* GraphQL */ `{ myGrievances { ${MINE} } }`;
const LIST = /* GraphQL */ `
  query List($filter: GrievanceFilterInput, $first: Int, $after: String) {
    grievances(filter: $filter, first: $first, after: $after) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges { node { ${STAFF} } }
    }
  }
`;
const ONE = /* GraphQL */ `query One($id: ID!) { grievance(id: $id) { ${STAFF} } }`;
const START = /* GraphQL */ `mutation Start($id: ID!) { startGrievance(id: $id) { ${STAFF} } }`;
const RESOLVE = /* GraphQL */ `
  mutation Resolve($id: ID!, $response: String!) {
    resolveGrievance(id: $id, input: { grievanceAnswerText: $response }) { ${STAFF} }
  }
`;
const CONTACT = /* GraphQL */ `{ privacyContact { name email phone } }`;
const SET_CONTACT = /* GraphQL */ `
  mutation SetContact($input: UpdatePrivacyContactInput!) {
    updatePrivacyContact(input: $input) { name email phone }
  }
`;

interface Person {
  firstName: Record<string, string>;
  lastName: Record<string, string> | null;
  admissionNumber: string | null;
}
interface Grievance {
  id: string;
  grievanceNumber: string;
  category: string;
  description: string;
  status: string;
  raisedAt: string;
  dueAt: string;
  overdue: boolean;
  response: string | null;
  resolvedAt: string | null;
  student: Person | null;
  studentNoLongerLinked?: boolean;
  raisedBy?: Person | null;
  resolvedBy?: Person | null;
}
interface Page {
  grievances: {
    totalCount: number;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    edges: { node: Grievance }[];
  };
}
interface Member {
  userId: string;
  membershipId: string;
  roleId: string;
  token: string;
}
interface Family extends Member {
  student: string;
  childMembershipId: string;
  childToken: string;
}

describe('privacy contact and grievances (ROV-172)', () => {
  let result: IntegrationAppResult;
  let a: TestInstitute;
  let b: TestInstitute;
  let adminToken: string;
  let adminTokenB: string;
  let principal: Member;
  let familyB: Family;
  let foreign: { id: string };

  const request = foreignIdRequests({
    httpServer: () => result.httpServer,
    foreignIds: () => [foreign.id, familyB.student],
    callerTokens: () => [adminToken, principal.token],
    specFile: import.meta.filename,
  });
  const send = <T>(token: string, query: string, variables?: Record<string, unknown>) =>
    request<T>({ query, variables, token });

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx('test:grievance'), fn);

  const tokenOf = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });

  async function insertRole(tx: DrizzleDB, inst: TestInstitute, role: DefaultRole) {
    const [row] = await tx
      .insert(roles)
      .values({
        tenantId: inst.tenantId,
        name: { en: `${role} ${randomUUID().slice(0, 8)}` },
        abilities: DEFAULT_ROLE_ABILITIES[role],
        ...BY,
      })
      .returning({ id: roles.id });
    return row.id;
  }

  async function insertMember(
    tx: DrizzleDB,
    inst: TestInstitute,
    roleId: string,
    firstName: string,
  ): Promise<Member> {
    const name = `griev_${randomUUID().slice(0, 12)}`;
    const [user] = await tx
      .insert(users)
      .values({ email: `${name}@test.local`, username: name, passwordHash: 'not-a-hash', ...BY })
      .returning({ id: users.id });
    const [membership] = await tx
      .insert(memberships)
      .values({ userId: user.id, roleId, tenantId: inst.tenantId, abilities: [], ...BY })
      .returning({ id: memberships.id });
    await tx.insert(userProfiles).values({ userId: user.id, firstName: { en: firstName }, ...BY });
    await tx
      .insert(tenantUserProfiles)
      .values({ userId: user.id, tenantId: inst.tenantId, firstName: { en: firstName }, ...BY });
    return {
      userId: user.id,
      membershipId: membership.id,
      roleId,
      token: createInstituteToken({
        sub: user.id,
        tenantId: inst.tenantId,
        membershipId: membership.id,
        roleId,
      }),
    };
  }

  const member = (inst: TestInstitute, role: DefaultRole, firstName: string = role) =>
    asAdmin(async (tx) => insertMember(tx, inst, await insertRole(tx, inst, role), firstName));

  /** A guardian with the parent role and one linked child. */
  async function family(inst: TestInstitute): Promise<Family> {
    return asAdmin(async (tx) => {
      const guardian = await insertMember(
        tx,
        inst,
        await insertRole(tx, inst, 'parent'),
        'Guardian',
      );
      const child = await insertMember(tx, inst, await insertRole(tx, inst, 'student'), 'Child');
      const [student] = await tx
        .insert(studentProfiles)
        .values({
          tenantId: inst.tenantId,
          userId: child.userId,
          membershipId: child.membershipId,
          admissionNumber: `ADM-${randomUUID().slice(0, 8)}`,
          admissionDate: '2026-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus: AcademicStatus.ENROLLED,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      const [profile] = await tx
        .insert(guardianProfiles)
        .values({
          tenantId: inst.tenantId,
          userId: guardian.userId,
          membershipId: guardian.membershipId,
          ...BY,
        })
        .returning({ id: guardianProfiles.id });
      await tx.insert(studentGuardianLinks).values({
        tenantId: inst.tenantId,
        studentProfileId: student.id,
        guardianProfileId: profile.id,
        relationship: 'MOTHER',
        isPrimaryContact: true,
        ...BY,
      });
      return {
        ...guardian,
        student: student.id,
        childMembershipId: child.membershipId,
        childToken: child.token,
      };
    });
  }

  const rowsOf = (tenantId: string) =>
    asAdmin((tx) =>
      tx
        .select({
          id: grievances.id,
          number: grievances.grievanceNumber,
          raisedBy: grievances.raisedByMembershipId,
          student: grievances.studentProfileId,
          description: grievances.description,
          status: grievances.status,
          dueAt: grievances.dueAt,
          createdAt: grievances.createdAt,
          response: grievances.response,
          resolvedAt: grievances.resolvedAt,
          resolvedBy: grievances.resolvedByMembershipId,
          version: grievances.version,
        })
        .from(grievances)
        .where(eq(grievances.tenantId, tenantId))
        .orderBy(asc(grievances.id)),
    );

  const raise = (token: string, input: Record<string, unknown> = {}) =>
    send<{ raiseGrievance: Grievance }>(token, RAISE, {
      input: { category: 'CORRECTION', grievanceText: TEXT, ...input },
    });
  async function raised(token: string, input: Record<string, unknown> = {}) {
    const res = await raise(token, input);
    expect(res.errors).toBeUndefined();
    if (!res.data) throw new Error('raiseGrievance returned no data');
    return res.data.raiseGrievance;
  }
  const codeOf = (res: { errors?: { extensions?: { code?: unknown } }[] }) =>
    res.errors?.[0]?.extensions?.code;

  beforeAll(async () => {
    result = await createIntegrationApp({ modules: [AppModule] });
    a = await createTestInstitute(result.db);
    b = await createTestInstitute(result.db);
    adminToken = tokenOf(a);
    adminTokenB = tokenOf(b);
    principal = await member(a, 'principal', 'Pooja');
    familyB = await family(b);
    foreign = await createTestGrievance(result.db, {
      tenantId: b.tenantId,
      raisedByMembershipId: familyB.membershipId,
      raisedByUserId: familyB.userId,
      studentProfileId: familyB.student,
    });
  });
  afterAll(async () => {
    await result?.close();
  });

  describe('raising', () => {
    it('should store a concern of a guardian about a linked child, due in 90 days', async () => {
      const home = await family(a);
      const before = await rowsOf(a.tenantId);
      const grievance = await raised(home.token, {
        grievanceText: `  ${TEXT}\r\n<b>Second</b> line  `,
        studentProfileId: home.student,
      });
      expect(grievance).toMatchObject({
        category: 'CORRECTION',
        description: `${TEXT}\n<b>Second</b> line`,
        status: 'OPEN',
        overdue: false,
        response: null,
        resolvedAt: null,
        student: { firstName: { en: 'Child' }, lastName: null },
      });
      expect(grievance.grievanceNumber).toMatch(/^GRV-\d{6}$/);
      const stored = (await rowsOf(a.tenantId)).filter(
        (row) => !before.some((old) => old.id === row.id),
      );
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        id: grievance.id,
        raisedBy: home.membershipId,
        student: home.student,
        status: 'OPEN',
      });
      const days = (stored[0].dueAt.getTime() - stored[0].createdAt.getTime()) / DAY_MS;
      expect(days).toBeCloseTo(90, 2);
    });

    it('should let a student name their own profile, and any member name none', async () => {
      const home = await family(a);
      const own = await raised(home.childToken, { studentProfileId: home.student });
      expect(own.student?.firstName).toEqual({ en: 'Child' });
      const teacher = await member(a, 'class_teacher');
      expect((await raised(teacher.token)).student).toBeNull();
    });

    it('should number the concerns of each institute in its own series', async () => {
      const c = await createTestInstitute(result.db);
      const token = tokenOf(c);
      expect((await raised(token)).grievanceNumber).toBe('GRV-000001');
      expect((await raised(token)).grievanceNumber).toBe('GRV-000002');
      expect(Number((await raised(adminToken)).grievanceNumber.slice(4))).toBeGreaterThan(0);
    });

    it("should refuse another family's child, a revoked link and another institute's student alike", async () => {
      const home = await family(a);
      const other = await family(a);
      const revoked = await family(a);
      await asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({
            accessRevokedAt: new Date(),
            accessRevokedBy: SYSTEM_USER_ID,
            isPrimaryContact: false,
          })
          .where(eq(studentGuardianLinks.studentProfileId, revoked.student)),
      );
      const before = await rowsOf(a.tenantId);
      const beforeB = await rowsOf(b.tenantId);
      for (const [token, studentProfileId] of [
        [home.token, other.student],
        [home.childToken, other.student],
        [revoked.token, revoked.student],
        [principal.token, home.student],
        [adminToken, familyB.student],
        [home.token, randomUUID()],
      ]) {
        const res = await raise(token, { studentProfileId });
        expect(codeOf(res)).toBe(ErrorCode.STUDENT_NOT_FOUND);
        expect(res.errors?.[0]?.message).toBe('Student not found');
      }
      expect(await rowsOf(a.tenantId)).toEqual(before);
      expect(await rowsOf(b.tenantId)).toEqual(beforeB);
    });

    it.each([
      ['empty', '   \n '],
      ['too short', 'nineteen characters'],
      // 10 characters that are 20 UTF-16 units.
      ['too short in characters', '😀'.repeat(10)],
      ['too long', 'x'.repeat(2001)],
      ['with a NUL', `${TEXT}\u0000`],
    ])('should refuse a text that is %s', async (_label, description) => {
      const before = await rowsOf(a.tenantId);
      expect(codeOf(await raise(adminToken, { grievanceText: description }))).toBe(
        ErrorCode.GRIEVANCE_INVALID,
      );
      expect(await rowsOf(a.tenantId)).toEqual(before);
    });

    it('should store the longest text, in characters outside the basic plane too', async () => {
      const teacher = await member(a, 'class_teacher');
      const description = '😀'.repeat(2000);
      expect((await raised(teacher.token, { grievanceText: description })).description).toBe(
        description,
      );
    });

    it('should stop at the limit, also for requests at the same time, and open again after an answer', async () => {
      const teacher = await member(a, 'class_teacher');
      const answers = await Promise.all(
        Array.from({ length: GRIEVANCE_OPEN_LIMIT + 3 }, () => raise(teacher.token)),
      );
      expect(answers.filter((res) => !res.errors)).toHaveLength(GRIEVANCE_OPEN_LIMIT);
      expect(answers.filter((res) => res.errors).map(codeOf)).toEqual(
        Array(3).fill(ErrorCode.GRIEVANCE_LIMIT_REACHED),
      );
      // Another member is not affected.
      expect((await raise((await member(a, 'class_teacher')).token)).errors).toBeUndefined();

      const first = answers.find((res) => res.data)?.data?.raiseGrievance.id;
      await send(principal.token, START, { id: first });
      expect(codeOf(await raise(teacher.token))).toBe(ErrorCode.GRIEVANCE_LIMIT_REACHED);
      const done = await send(principal.token, RESOLVE, { id: first, response: 'Corrected.' });
      expect(done.errors).toBeUndefined();
      expect((await raise(teacher.token)).errors).toBeUndefined();
    });
  });

  describe('reading', () => {
    it('should return to a member only what they raised, newest first', async () => {
      const home = await family(a);
      const other = await family(a);
      const first = await raised(home.token);
      const second = await raised(home.token, { category: 'ACCESS' });
      await raised(other.token);
      await raised(home.childToken);
      const mine = await send<{ myGrievances: Grievance[] }>(home.token, MY);
      expect(mine.data?.myGrievances).toEqual([second, first]);
      expect(mine.data?.myGrievances[0]).not.toHaveProperty('raisedBy');
    });

    it('should not name a child the guardian is no longer linked to', async () => {
      const home = await family(a);
      const about = await raised(home.token, { studentProfileId: home.student });
      const general = await raised(home.token);
      const byChild = await raised(home.childToken, { studentProfileId: home.student });
      await asAdmin((tx) =>
        tx
          .update(studentGuardianLinks)
          .set({
            accessRevokedAt: new Date(),
            accessRevokedBy: SYSTEM_USER_ID,
            isPrimaryContact: false,
          })
          .where(eq(studentGuardianLinks.studentProfileId, home.student)),
      );
      const mine = await send<{ myGrievances: Grievance[] }>(home.token, MY);
      expect(mine.data?.myGrievances).toEqual([
        general,
        { ...about, student: null, studentNoLongerLinked: true },
      ]);
      const own = await send<{ myGrievances: Grievance[] }>(home.childToken, MY);
      expect(own.data?.myGrievances).toEqual([byChild]);
      expect(own.data?.myGrievances[0].student?.firstName).toEqual({ en: 'Child' });
      const staff = await send<{ grievance: Grievance }>(principal.token, ONE, { id: about.id });
      expect(staff.data?.grievance.student?.firstName).toEqual({ en: 'Child' });
    });

    it('should list the newest 100 of a member', async () => {
      const teacher = await member(a, 'class_teacher');
      for (let i = 0; i < 101; i += 1) {
        await createTestGrievance(result.db, {
          tenantId: a.tenantId,
          raisedByMembershipId: teacher.membershipId,
          raisedByUserId: teacher.userId,
          resolvedBy: { membershipId: principal.membershipId, userId: principal.userId },
        });
      }
      const newest = await raised(teacher.token);
      const mine = await send<{ myGrievances: Grievance[] }>(teacher.token, MY);
      expect(mine.data?.myGrievances).toHaveLength(100);
      expect(mine.data?.myGrievances[0].id).toBe(newest.id);
    });

    it('should refuse everybody but the principal and the institute admin', async () => {
      const home = await family(a);
      const { id } = await raised(home.token);
      const before = await rowsOf(a.tenantId);
      const callers = [
        home.token,
        home.childToken,
        ...(await Promise.all(
          (
            [
              'vice_principal',
              'academic_coordinator',
              'admin_clerk',
              'accountant',
              'class_teacher',
              'subject_teacher',
            ] as const
          ).map(async (role) => (await member(a, role)).token),
        )),
      ];
      for (const token of callers) {
        for (const [query, variables] of [
          [LIST, {}],
          [ONE, { id }],
          [START, { id }],
          [RESOLVE, { id, response: 'No.' }],
        ] as const) {
          expect(codeOf(await send(token, query, variables))).toBe(ErrorCode.FORBIDDEN);
        }
      }
      expect(await rowsOf(a.tenantId)).toEqual(before);
      for (const token of [principal.token, adminToken]) {
        const res = await send<{ grievance: Grievance }>(token, ONE, { id });
        expect(res.data?.grievance).toMatchObject({
          id,
          raisedBy: { firstName: { en: 'Guardian' } },
          resolvedBy: null,
        });
      }
    });

    it('should list the own institute only, page by page and by status', async () => {
      const c = await createTestInstitute(result.db);
      const token = tokenOf(c);
      const ids: string[] = [];
      for (let i = 0; i < 4; i += 1) ids.unshift((await raised(token)).id);
      await send(token, START, { id: ids[3] });
      await send(token, RESOLVE, { id: ids[2], response: 'Done.' });

      const page1 = await send<Page>(token, LIST, { first: 3 });
      expect(page1.data?.grievances.totalCount).toBe(4);
      expect(page1.data?.grievances.edges.map(({ node }) => node.id)).toEqual(ids.slice(0, 3));
      expect(page1.data?.grievances.pageInfo.hasNextPage).toBe(true);
      const page2 = await send<Page>(token, LIST, {
        first: 3,
        after: page1.data?.grievances.pageInfo.endCursor,
      });
      expect(page2.data?.grievances.edges.map(({ node }) => node.id)).toEqual(ids.slice(3));
      expect(page2.data?.grievances.pageInfo.hasNextPage).toBe(false);

      const open = await send<Page>(token, LIST, { filter: { status: 'OPEN' } });
      expect(open.data?.grievances.edges.map(({ node }) => node.id)).toEqual(ids.slice(0, 2));
      expect(codeOf(await send(token, LIST, { after: 'nonsense' }))).toBe(
        ErrorCode.VALIDATION_FAILED,
      );
    });

    it('should mark and filter what is past its due time and not answered', async () => {
      const c = await createTestInstitute(result.db);
      const token = tokenOf(c);
      const late = await raised(token);
      const answered = await raised(token);
      const fresh = await raised(token);
      await asAdmin((tx) =>
        tx
          .update(grievances)
          .set({
            createdAt: new Date(Date.now() - 91 * DAY_MS),
            dueAt: new Date(Date.now() - DAY_MS),
          })
          .where(eq(grievances.tenantId, c.tenantId)),
      );
      await asAdmin((tx) =>
        tx
          .update(grievances)
          .set({ dueAt: new Date(Date.now() + DAY_MS) })
          .where(eq(grievances.id, fresh.id)),
      );
      await send(token, RESOLVE, { id: answered.id, response: 'Done.' });

      const overdue = await send<Page>(token, LIST, { filter: { overdue: true } });
      expect(overdue.data?.grievances.totalCount).toBe(1);
      expect(overdue.data?.grievances.edges.map(({ node }) => [node.id, node.overdue])).toEqual([
        [late.id, true],
      ]);
      const all = await send<Page>(token, LIST);
      expect(all.data?.grievances.edges.map(({ node }) => node.overdue)).toEqual([
        false,
        false,
        true,
      ]);
    });
  });

  describe('answering', () => {
    it('should start and answer, and show the answer to the member who raised it', async () => {
      const home = await family(a);
      const { id } = await raised(home.token);
      const started = await send<{ startGrievance: Grievance }>(principal.token, START, { id });
      expect(started.data?.startGrievance.status).toBe('IN_PROGRESS');
      const answer = await send<{ resolveGrievance: Grievance }>(principal.token, RESOLVE, {
        id,
        response: '  Corrected.\r\nSee the profile.  ',
      });
      expect(answer.data?.resolveGrievance).toMatchObject({
        status: 'RESOLVED',
        response: 'Corrected.\nSee the profile.',
        resolvedBy: { firstName: { en: 'Pooja' } },
      });
      const [stored] = (await rowsOf(a.tenantId)).filter((row) => row.id === id);
      expect(stored).toMatchObject({
        status: 'RESOLVED',
        description: TEXT,
        resolvedBy: principal.membershipId,
        version: 3,
      });
      expect(stored.resolvedAt).toBeInstanceOf(Date);
      const mine = await send<{ myGrievances: Grievance[] }>(home.token, MY);
      expect(mine.data?.myGrievances[0]).toMatchObject({
        status: 'RESOLVED',
        response: 'Corrected.\nSee the profile.',
      });
    });

    it('should answer an open one without starting it', async () => {
      const { id } = await raised((await member(a, 'class_teacher')).token);
      const res = await send(adminToken, RESOLVE, { id, response: 'Done.' });
      expect(res.errors).toBeUndefined();
    });

    it('should refuse to start twice, to answer twice and to start after an answer', async () => {
      const { id } = await raised((await member(a, 'class_teacher')).token);
      await send(principal.token, START, { id });
      expect(codeOf(await send(principal.token, START, { id }))).toBe(
        ErrorCode.INVALID_STATE_TRANSITION,
      );
      await send(principal.token, RESOLVE, { id, response: 'First.' });
      const before = await rowsOf(a.tenantId);
      expect(codeOf(await send(principal.token, START, { id }))).toBe(
        ErrorCode.INVALID_STATE_TRANSITION,
      );
      expect(codeOf(await send(principal.token, RESOLVE, { id, response: 'Second.' }))).toBe(
        ErrorCode.INVALID_STATE_TRANSITION,
      );
      expect(await rowsOf(a.tenantId)).toEqual(before);
    });

    it('should let one of two answers at the same time through', async () => {
      const { id } = await raised((await member(a, 'class_teacher')).token);
      const both = await Promise.all(
        ['One.', 'Two.'].map((response) => send(principal.token, RESOLVE, { id, response })),
      );
      expect(both.map(codeOf).filter(Boolean)).toEqual([ErrorCode.INVALID_STATE_TRANSITION]);
    });

    it('should keep an answer when a start arrives at the same time', async () => {
      const { id } = await raised((await member(a, 'class_teacher')).token);
      const [, answer] = await Promise.all([
        send(principal.token, START, { id }),
        send(adminToken, RESOLVE, { id, response: 'Done.' }),
      ]);
      expect(answer.errors).toBeUndefined();
      const [stored] = (await rowsOf(a.tenantId)).filter((row) => row.id === id);
      expect(stored).toMatchObject({ status: 'RESOLVED', response: 'Done.' });
    });

    it.each([
      ['empty', ' \n '],
      ['too long', 'x'.repeat(2001)],
      ['with a NUL', 'Done\u0000'],
    ])('should refuse an answer that is %s', async (_label, response) => {
      const { id } = await raised((await member(a, 'class_teacher')).token);
      expect(codeOf(await send(principal.token, RESOLVE, { id, response }))).toBe(
        ErrorCode.GRIEVANCE_INVALID,
      );
      const [stored] = (await rowsOf(a.tenantId)).filter((row) => row.id === id);
      expect(stored).toMatchObject({ status: 'OPEN', response: null });
    });
  });

  it("should answer another institute's grievance like one that does not exist (grievance, startGrievance, resolveGrievance)", async () => {
    const before = await rowsOf(b.tenantId);
    for (const token of [adminToken, principal.token]) {
      for (const [query, variables] of [
        [ONE, { id: foreign.id }],
        [START, { id: foreign.id }],
        [RESOLVE, { id: foreign.id, response: 'Taken over.' }],
      ] as const) {
        const res = await send(token, query, variables);
        expect(codeOf(res)).toBe(ErrorCode.GRIEVANCE_NOT_FOUND);
      }
    }
    const list = await send<Page>(adminToken, LIST, { first: 100 });
    expect(list.data?.grievances.edges.map(({ node }) => node.id)).not.toContain(foreign.id);
    expect(await rowsOf(b.tenantId)).toEqual(before);
    const own = await send<{ grievance: Grievance }>(adminTokenB, ONE, { id: foreign.id });
    expect(own.data?.grievance.id).toBe(foreign.id);
  });

  it('should refuse a platform token on every operation', async () => {
    const token = createPlatformToken({
      sub: SEED_IDS.USER_ADMIN,
      membershipId: randomUUID(),
      roleId: SEED_IDS.ROLE_PLATFORM_ADMIN,
    });
    for (const [query, variables] of [
      [RAISE, { input: { category: 'OTHER', grievanceText: TEXT } }],
      [MY, {}],
      [LIST, {}],
      [CONTACT, {}],
      [SET_CONTACT, { input: { name: 'Asha', email: 'a@x.test' } }],
    ] as const) {
      expect((await send(token, query, variables)).errors?.length).toBe(1);
    }
  });

  describe('an impersonation session', () => {
    async function actingAs(target: Member, readOnly: boolean) {
      const [session] = await asAdmin((tx) =>
        tx
          .insert(impersonationSessions)
          .values({
            impersonatorId: SEED_IDS.USER_ADMIN,
            impersonatorScope: 'platform',
            targetUserId: target.userId,
            targetTenantId: a.tenantId,
            reason: 'Test of the privacy page',
            expiresAt: new Date(Date.now() + 30 * 60 * 1000),
          })
          .returning({ id: impersonationSessions.id }),
      );
      return createImpersonationToken({
        sub: target.userId,
        tenantId: a.tenantId,
        membershipId: target.membershipId,
        roleId: target.roleId,
        impersonatorId: SEED_IDS.USER_ADMIN,
        impersonationSessionId: session.id,
        readOnly,
      });
    }

    it.each([
      ['full', false, ErrorCode.IMPERSONATION_OWN_ACCOUNT],
      ['view-only', true, ErrorCode.IMPERSONATION_READ_ONLY],
    ])(
      'should refuse every grievance operation of a %s session and store nothing',
      async (_kind, readOnly, writeCode) => {
        const home = await family(a);
        const mine = await raised(home.token);
        const before = await rowsOf(a.tenantId);
        const asGuardian = await actingAs(home, readOnly);
        const asPrincipal = await actingAs(principal, readOnly);
        const calls: [string, string, Record<string, unknown>, string][] = [
          [asGuardian, RAISE, { input: { category: 'OTHER', grievanceText: TEXT } }, writeCode],
          [asGuardian, MY, {}, ErrorCode.IMPERSONATION_OWN_ACCOUNT],
          [asPrincipal, LIST, {}, ErrorCode.IMPERSONATION_OWN_ACCOUNT],
          [asPrincipal, ONE, { id: mine.id }, ErrorCode.IMPERSONATION_OWN_ACCOUNT],
          [asPrincipal, START, { id: mine.id }, writeCode],
          [asPrincipal, RESOLVE, { id: mine.id, response: 'No.' }, writeCode],
        ];
        for (const [token, query, variables, code] of calls) {
          const res = await send(token, query, variables);
          expect(codeOf(res)).toBe(code);
          expect(res.data?.valueOf() ?? null).toSatisfy(
            (data: unknown) =>
              data === null || Object.values(data as object).every((v) => v === null),
          );
        }
        expect(await rowsOf(a.tenantId)).toEqual(before);
        const own = await send<{ myGrievances: Grievance[] }>(home.token, MY);
        expect(own.data?.myGrievances).toEqual([mine]);
        const staff = await send<{ grievance: Grievance }>(principal.token, ONE, { id: mine.id });
        expect(staff.data?.grievance.id).toBe(mine.id);
        // The contact is for everybody.
        expect((await send(asGuardian, CONTACT)).errors).toBeUndefined();
      },
    );
  });

  it('should keep the raised text and the answer out of every audit event', async () => {
    const emit = vi.spyOn(result.app.get(AuditEmitter), 'emit');
    const secret = `Private text ${randomUUID()}`;
    const answer = `Private answer ${randomUUID()}`;
    const home = await family(a);
    const { id } = await raised(home.token, { grievanceText: secret });
    // Refused: a text that is not valid, another family's child, an unknown id, a second answer.
    await raise(home.token, { grievanceText: `${secret}\u0000` });
    await raise(home.token, { grievanceText: secret, studentProfileId: familyB.student });
    await send(principal.token, RESOLVE, { id, response: `${answer}\u0000` });
    await send(principal.token, RESOLVE, { id, response: answer });
    await send(principal.token, RESOLVE, { id, response: answer });
    await send(principal.token, RESOLVE, { id: randomUUID(), response: answer });
    await send(home.token, RESOLVE, { id, response: answer });

    const events = await vi.waitFor(() => {
      const found = emit.mock.calls
        .map(([payload]) => payload)
        .filter(({ action }) => action === 'raiseGrievance' || action === 'resolveGrievance');
      // Three raises and four answers; the role without the ability is stopped before the event.
      expect(found.length).toBeGreaterThanOrEqual(7);
      return found;
    });
    for (const event of events) {
      const row = JSON.stringify(event);
      expect(row).not.toContain(secret);
      expect(row).not.toContain(answer);
      expect(row).toContain('[REDACTED]');
    }
    expect(events.some(({ metadata }) => JSON.stringify(metadata).includes('"error"'))).toBe(true);
    emit.mockRestore();
  });

  it('should keep the name of a member who left', async () => {
    const teacher = await member(a, 'class_teacher', 'Departed');
    const { id } = await raised(teacher.token);
    await asAdmin((tx) =>
      tx
        .update(memberships)
        .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(memberships.id, teacher.membershipId)),
    );
    const res = await send<{ grievance: Grievance }>(principal.token, ONE, { id });
    expect(res.data?.grievance.raisedBy?.firstName).toEqual({ en: 'Departed' });
  });

  it('should keep the concerns of one person apart in two institutes', async () => {
    const inA = await member(a, 'class_teacher', 'Asha in A');
    const inB = await asAdmin(async (tx) => {
      const roleId = await insertRole(tx, b, 'class_teacher');
      const [membership] = await tx
        .insert(memberships)
        .values({ userId: inA.userId, roleId, tenantId: b.tenantId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      await tx.insert(tenantUserProfiles).values({
        userId: inA.userId,
        tenantId: b.tenantId,
        firstName: { en: 'Asha in B' },
        ...BY,
      });
      return createInstituteToken({
        sub: inA.userId,
        tenantId: b.tenantId,
        membershipId: membership.id,
        roleId,
      });
    });
    const rowA = await raised(inA.token);
    const rowB = await raised(inB);
    const mineOf = async (token: string) =>
      (await send<{ myGrievances: Grievance[] }>(token, MY)).data?.myGrievances.map(({ id }) => id);
    expect(await mineOf(inA.token)).toEqual([rowA.id]);
    expect(await mineOf(inB)).toEqual([rowB.id]);
    const staffA = await send<{ grievance: Grievance }>(adminToken, ONE, { id: rowA.id });
    expect(staffA.data?.grievance.raisedBy?.firstName).toEqual({ en: 'Asha in A' });
    const staffB = await send<{ grievance: Grievance }>(adminTokenB, ONE, { id: rowB.id });
    expect(staffB.data?.grievance.raisedBy?.firstName).toEqual({ en: 'Asha in B' });
  });

  describe('privacy contact', () => {
    const contactOf = async (token: string) =>
      (await send<{ privacyContact: unknown }>(token, CONTACT)).data?.privacyContact;

    it('should set the contact, show it to every member and to no other institute', async () => {
      const c = await createTestInstitute(result.db);
      const token = tokenOf(c);
      expect(await contactOf(token)).toBeNull();
      const other = await contactOf(adminTokenB);
      const res = await send<{ updatePrivacyContact: unknown }>(token, SET_CONTACT, {
        input: { name: '  Asha Rao ', email: 'privacy@x.test', phone: ' ' },
      });
      expect(res.data?.updatePrivacyContact).toEqual({
        name: 'Asha Rao',
        email: 'privacy@x.test',
        phone: null,
      });
      const guardian = await family(c);
      expect(await contactOf(guardian.token)).toEqual(res.data?.updatePrivacyContact);
      expect(await contactOf(adminTokenB)).toEqual(other);
    });

    it('should replace the contact and leave the other settings as they are', async () => {
      const c = await createTestInstitute(result.db);
      const token = tokenOf(c);
      await asAdmin((tx) =>
        tx
          .insert(instituteConfigs)
          .values({ tenantId: c.tenantId, openingTime: '08:15:00', ...BY })
          .onConflictDoNothing(),
      );
      const stored = () =>
        asAdmin((tx) =>
          tx
            .select({
              openingTime: instituteConfigs.openingTime,
              contact: instituteConfigs.grievanceContact,
            })
            .from(instituteConfigs)
            .where(eq(instituteConfigs.tenantId, c.tenantId)),
        );
      const [{ openingTime }] = await stored();
      await send(token, SET_CONTACT, { input: { name: 'Asha', email: 'a@x.test' } });
      await send(token, SET_CONTACT, { input: { name: 'Ravi', phone: '+91 98765-43210' } });
      expect(await stored()).toEqual([
        { openingTime, contact: { name: 'Ravi', email: null, phone: '+91 98765-43210' } },
      ]);
    });

    it.each([
      ['no way to reach the person', { name: 'Asha' }],
      ['blank ways', { name: 'Asha', email: ' ', phone: '' }],
      ['a short name', { name: 'A', email: 'a@x.test' }],
      ['a name with a NUL', { name: 'As\u0000ha', email: 'a@x.test' }],
      ['a bad e-mail', { name: 'Asha', email: 'not-an-email' }],
      ['a bad phone', { name: 'Asha', phone: 'call me' }],
    ])('should refuse %s', async (_label, input) => {
      const before = await contactOf(adminToken);
      expect(codeOf(await send(adminToken, SET_CONTACT, { input }))).toBe(
        ErrorCode.PRIVACY_CONTACT_INVALID,
      );
      expect(await contactOf(adminToken)).toEqual(before);
    });

    it('should refuse a member without the ability', async () => {
      const home = await family(a);
      const teacher = await member(a, 'class_teacher');
      for (const token of [home.token, teacher.token]) {
        const res = await send(token, SET_CONTACT, { input: { name: 'Asha', email: 'a@x.test' } });
        expect(codeOf(res)).toBe(ErrorCode.FORBIDDEN);
      }
    });
  });
});
