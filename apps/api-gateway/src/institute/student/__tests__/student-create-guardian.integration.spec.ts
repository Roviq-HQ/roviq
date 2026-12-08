/**
 * ROV-203: a student is created together with their guardian, a new one or one already in the
 * institute, in one transaction. A refusal leaves no student, guardian, account or message.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { setTimeout } from 'node:timers/promises';
import { AuditEmitter } from '@roviq/audit';
import {
  type AbilityRule,
  AcademicStatus,
  AdmissionType,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  DefaultRoles,
  ErrorCode,
  GuardianRelationship,
  SocialCategory,
} from '@roviq/common-types';
import {
  academicYears,
  type DrizzleDB,
  guardianProfiles,
  memberships,
  mkAdminCtx,
  mkInstituteCtx,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  users,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { NOTIFICATION_SUBJECTS } from '@roviq/notifications';
import { createListedLogger, requestLoggerParams } from '@roviq/telemetry';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import { Logger, PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../../app/app.module.ts';
import { IdentityService } from '../../../auth/identity.service.ts';
import { lockGuardian } from '../../guardian/repositories/guardian-rows.ts';
import { admitWithGuardian } from '../repositories/admit-with-guardian.ts';
import { StudentRepository } from '../repositories/student.repository.ts';

const ORIGIN = 'test:student-create-guardian';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const NEW_PROFILE = {
  admissionDate: '2026-11-26',
  admissionClass: null,
  admissionType: AdmissionType.NEW,
  academicStatus: AcademicStatus.ENROLLED,
  socialCategory: SocialCategory.GENERAL,
  caste: null,
  isMinority: false,
  minorityType: null,
  isBpl: false,
  isCwsn: false,
  cwsnType: null,
  isRteAdmitted: false,
  rteCertificate: null,
  previousSchoolName: null,
  previousSchoolBoard: null,
  previousSchoolUdise: null,
  incomingTcNumber: null,
  incomingTcDate: null,
};

const CREATE_STUDENT = /* GraphQL */ `
  mutation CreateStudent($input: CreateStudentInput!) {
    createStudent(input: $input) {
      id
      userId
    }
  }
`;

const LIMITED = { id: randomUUID() };

describe('createStudent with a guardian (ROV-203)', () => {
  let result: IntegrationAppResult;
  let inst: TestInstitute;
  let place: { academicYearId: string; standardId: string; sectionId: string };
  let token: string;
  let clerkToken: string;
  let parentRoleId: string;
  let emit: ReturnType<typeof vi.spyOn>;
  const lines: string[] = [];

  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(result.db, mkAdminCtx(ORIGIN), fn);

  const addRole = async (name: string, abilities: AbilityRule[] = []) => {
    const [role] = await asAdmin((tx) =>
      tx
        .insert(roles)
        .values({
          name: { en: name },
          scope: 'institute',
          tenantId: inst.tenantId,
          abilities,
          isDefault: false,
          isSystem: false,
          ...BY,
        })
        .returning({ id: roles.id }),
    );
    return role.id;
  };

  const addMember = (roleId: string) =>
    asAdmin(async (tx) => {
      const suffix = randomUUID().slice(0, 8);
      const [user] = await tx
        .insert(users)
        .values({
          email: `rov203_${suffix}@test.local`,
          username: `rov203_${suffix}`,
          passwordHash: 'not-a-real-hash',
          ...BY,
        })
        .returning({ id: users.id });
      await tx
        .insert(tenantUserProfiles)
        .values({ tenantId: inst.tenantId, userId: user.id, firstName: { en: 'Sunita' }, ...BY });
      const [membership] = await tx
        .insert(memberships)
        .values({ userId: user.id, roleId, tenantId: inst.tenantId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      return { userId: user.id, membershipId: membership.id };
    });

  const addGuardian = async () => {
    const member = await addMember(parentRoleId);
    const [guardian] = await asAdmin((tx) =>
      tx
        .insert(guardianProfiles)
        .values({ tenantId: inst.tenantId, ...member, ...BY })
        .returning({ id: guardianProfiles.id }),
    );
    return { ...member, id: guardian.id };
  };

  const create = (guardian: Record<string, unknown> | undefined, as = token) =>
    gqlRequest<{ createStudent: { id: string; userId: string } }>(result.httpServer, {
      query: CREATE_STUDENT,
      variables: {
        input: { firstName: { en: 'Aarav' }, lastName: { en: 'Mehta' }, guardian, ...place },
      },
      token: as,
    });

  const linksOf = (studentProfileId: string) =>
    asAdmin((tx) =>
      tx
        .select({
          guardianProfileId: studentGuardianLinks.guardianProfileId,
          relationship: studentGuardianLinks.relationship,
          isPrimaryContact: studentGuardianLinks.isPrimaryContact,
          isEmergencyContact: studentGuardianLinks.isEmergencyContact,
          canPickup: studentGuardianLinks.canPickup,
          livesWith: studentGuardianLinks.livesWith,
        })
        .from(studentGuardianLinks)
        .where(eq(studentGuardianLinks.studentProfileId, studentProfileId)),
    );

  /** Every row and account a refused create could leave behind. */
  const written = () =>
    asAdmin(async (tx) => {
      const { tenantId } = inst;
      return {
        accounts: await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.originTenantId, tenantId))
          .orderBy(users.id),
        memberships: await tx
          .select({ id: memberships.id })
          .from(memberships)
          .where(eq(memberships.tenantId, tenantId))
          .orderBy(memberships.id),
        copies: await tx
          .select({ id: tenantUserProfiles.id })
          .from(tenantUserProfiles)
          .where(eq(tenantUserProfiles.tenantId, tenantId))
          .orderBy(tenantUserProfiles.id),
        students: await tx
          .select({ id: studentProfiles.id })
          .from(studentProfiles)
          .where(eq(studentProfiles.tenantId, tenantId))
          .orderBy(studentProfiles.id),
        guardians: await tx
          .select({ id: guardianProfiles.id })
          .from(guardianProfiles)
          .where(eq(guardianProfiles.tenantId, tenantId))
          .orderBy(guardianProfiles.id),
        links: await tx
          .select({ id: studentGuardianLinks.id })
          .from(studentGuardianLinks)
          .where(eq(studentGuardianLinks.tenantId, tenantId))
          .orderBy(studentGuardianLinks.id),
      };
    });

  const refused = async (
    guardian: Record<string, unknown>,
    code: string,
    as = token,
  ): Promise<void> => {
    const before = await written();
    const res = await create(guardian, as);
    expect(res.errors?.[0]?.extensions?.code).toBe(code);
    expect(res.data ?? null).toBeNull();
    expect(await written()).toEqual(before);
    expect(emit).not.toHaveBeenCalled();
  };

  const newGuardian = (person: Record<string, unknown> = {}) => ({
    relationship: GuardianRelationship.MOTHER,
    newGuardian: { firstName: { en: 'Sunita' }, lastName: { en: 'Mehta' }, ...person },
  });

  const welcomes = () =>
    emit.mock.calls.filter(
      ([subject]: unknown[]) => subject === NOTIFICATION_SUBJECTS.USER_CREATED,
    );

  beforeAll(async () => {
    const stream = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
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
    // As main.ts does: every `new Logger(...)` of the application writes through pino.
    result.app.useLogger(result.app.get(Logger));
    inst = await createTestInstitute(result.db);
    token = createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });
    await addRole(DefaultRoles.Student);
    parentRoleId = await addRole(DefaultRoles.Parent);
    const clerkRoleId = await addRole('Admissions only', [
      { action: 'manage', subject: 'Student' },
    ]);
    const clerk = await addMember(clerkRoleId);
    clerkToken = createInstituteToken({
      sub: clerk.userId,
      tenantId: inst.tenantId,
      membershipId: clerk.membershipId,
      roleId: clerkRoleId,
    });
    place = await asAdmin(async (tx) => {
      const { tenantId } = inst;
      const [year] = await tx
        .insert(academicYears)
        .values({
          tenantId,
          label: '2026-27',
          startDate: '2026-04-01',
          endDate: '2027-03-31',
          isActive: true,
          status: 'ACTIVE',
          ...BY,
        })
        .returning({ id: academicYears.id });
      const [standard] = await tx
        .insert(standards)
        .values({
          tenantId,
          academicYearId: year.id,
          name: { en: 'Class 5' },
          numericOrder: 5,
          level: 'PRIMARY',
          ...BY,
        })
        .returning({ id: standards.id });
      const [section] = await tx
        .insert(sections)
        .values({
          tenantId,
          standardId: standard.id,
          academicYearId: year.id,
          name: { en: 'A' },
          displayLabel: 'Class 5-A',
          capacity: 40,
          ...BY,
        })
        .returning({ id: sections.id });
      return { academicYearId: year.id, standardId: standard.id, sectionId: section.id };
    });
  });

  beforeEach(() => {
    emit?.mockRestore();
    emit = vi.spyOn(result.app.get(EventBusService), 'emit');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await result?.close();
  });

  it('links a guardian already in the institute, as primary contact unless told otherwise', async () => {
    const guardian = await addGuardian();

    const first = await create({
      guardianProfileId: guardian.id,
      relationship: GuardianRelationship.FATHER,
    });
    const second = await create({
      guardianProfileId: guardian.id,
      relationship: GuardianRelationship.FATHER,
      isPrimaryContact: false,
    });

    assert(first.data && second.data);
    expect(await linksOf(first.data.createStudent.id)).toEqual([
      {
        guardianProfileId: guardian.id,
        relationship: 'FATHER',
        isPrimaryContact: true,
        isEmergencyContact: false,
        canPickup: true,
        livesWith: true,
      },
    ]);
    expect(await linksOf(second.data.createStudent.id)).toMatchObject([
      { isPrimaryContact: false },
    ]);
    expect(emit).toHaveBeenCalledWith(EVENT_PATTERNS.GUARDIAN.linked, {
      guardianProfileId: guardian.id,
      studentProfileId: first.data.createStudent.id,
      relationship: 'FATHER',
      tenantId: inst.tenantId,
    });
    expect(welcomes()).toEqual([]);
  });

  it('adds a new guardian with their own account and sends their sign-in details once', async () => {
    const email = `sunita.${randomUUID()}@example.test`;

    const res = await create(newGuardian({ email, phone: '9876543210', occupation: 'Doctor' }));

    expect(res.errors).toBeUndefined();
    assert(res.data);
    const [link] = await linksOf(res.data.createStudent.id);
    expect(link).toMatchObject({ relationship: 'MOTHER', isPrimaryContact: true });
    const [row] = await asAdmin((tx) =>
      tx
        .select({
          userId: guardianProfiles.userId,
          occupation: guardianProfiles.occupation,
          roleId: memberships.roleId,
          email: users.email,
          originTenantId: users.originTenantId,
          firstName: tenantUserProfiles.firstName,
        })
        .from(guardianProfiles)
        .innerJoin(memberships, eq(memberships.id, guardianProfiles.membershipId))
        .innerJoin(users, eq(users.id, guardianProfiles.userId))
        .innerJoin(tenantUserProfiles, eq(tenantUserProfiles.userId, guardianProfiles.userId))
        .where(eq(guardianProfiles.id, link.guardianProfileId)),
    );
    expect(row).toMatchObject({
      occupation: 'Doctor',
      roleId: parentRoleId,
      email,
      originTenantId: inst.tenantId,
      firstName: { en: 'Sunita' },
    });
    expect(row.userId).not.toBe(res.data.createStudent.userId);
    expect(welcomes()).toHaveLength(1);
    expect(welcomes()[0][1]).toMatchObject({ userId: row.userId, email, phone: '+919876543210' });
  });

  it('sends nothing to a new guardian without an email or a phone', async () => {
    const res = await create(newGuardian());

    expect(res.errors).toBeUndefined();
    expect(welcomes()).toEqual([]);
  });

  it('never joins a new guardian to an account that has the same phone', async () => {
    const one = await create(newGuardian({ phone: '9876500001' }));
    const two = await create(newGuardian({ phone: '9876500001' }));

    assert(one.data && two.data);
    const [a] = await linksOf(one.data.createStudent.id);
    const [b] = await linksOf(two.data.createStudent.id);
    expect(a.guardianProfileId).not.toBe(b.guardianProfileId);
  });

  it('refuses a deleted guardian', async () => {
    const guardian = await addGuardian();
    await asAdmin((tx) =>
      tx
        .update(guardianProfiles)
        .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
        .where(eq(guardianProfiles.id, guardian.id)),
    );

    await refused(
      { guardianProfileId: guardian.id, relationship: GuardianRelationship.FATHER },
      ErrorCode.GUARDIAN_NOT_FOUND,
    );
  });

  it('refuses a guardian deleted between the check and the write', async () => {
    const guardian = await addGuardian();
    const repository = result.app.get(StudentRepository);
    const admit = repository.admitWithGuardian.bind(repository);
    const spy = vi
      .spyOn(repository, 'admitWithGuardian')
      .mockImplementationOnce(async (...args) => {
        await asAdmin((tx) =>
          tx
            .update(guardianProfiles)
            .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
            .where(eq(guardianProfiles.id, guardian.id)),
        );
        return admit(...args);
      });

    await refused(
      { guardianProfileId: guardian.id, relationship: GuardianRelationship.FATHER },
      ErrorCode.GUARDIAN_NOT_FOUND,
    );
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('refuses an email another account has, and leaves nothing', async () => {
    const email = `taken.${randomUUID()}@example.test`;
    expect((await create(newGuardian({ email }))).errors).toBeUndefined();
    emit.mockClear();

    await refused(newGuardian({ email }), ErrorCode.EMAIL_TAKEN);
  });

  it('removes both accounts and sends nothing when the write fails', async () => {
    const repository = result.app.get(StudentRepository);
    const admit = repository.admitWithGuardian.bind(repository);
    const spy = vi
      .spyOn(repository, 'admitWithGuardian')
      .mockImplementationOnce(async (student, guardian) =>
        admit({ ...student, sectionId: randomUUID() }, guardian),
      );

    await refused(
      newGuardian({ email: `gone.${randomUUID()}@example.test`, phone: '9876500002' }),
      ErrorCode.SECTION_NOT_FOUND,
    );
    spy.mockRestore();
  });

  it('rolls the student back when the link cannot be written', async () => {
    const guardian = await addGuardian();
    const repository = result.app.get(StudentRepository);
    const admit = repository.admitWithGuardian.bind(repository);
    const spy = vi
      .spyOn(repository, 'admitWithGuardian')
      .mockImplementationOnce(async (student, data) =>
        // Refused by the relationship enum, after the student's rows are written.
        admit(student, JSON.parse(JSON.stringify(data).replace('FATHER', 'NOBODY'))),
      );

    await refused(
      { guardianProfileId: guardian.id, relationship: GuardianRelationship.FATHER },
      ErrorCode.INTERNAL_ERROR,
    );
    spy.mockRestore();
  });

  it.each([
    [
      'both a guardian and a new one',
      () => ({ ...newGuardian(), guardianProfileId: randomUUID() }),
    ],
    ['neither', () => ({ relationship: GuardianRelationship.FATHER })],
  ])('refuses %s', (_name, guardian) => refused(guardian(), ErrorCode.VALIDATION_FAILED));

  it('refuses a malformed phone of the new guardian', () =>
    refused(newGuardian({ phone: '12' }), ErrorCode.VALIDATION_FAILED));

  it.each([
    ['only some guardians', [{ action: 'manage', subject: 'Guardian', conditions: LIMITED }]],
    [
      'all but some guardians',
      [
        { action: 'manage', subject: 'Guardian' },
        { action: 'manage', subject: 'Guardian', conditions: LIMITED, inverted: true },
      ],
    ],
  ] satisfies [string, AbilityRule[]][])('refuses a role that may add %s', async (_name, rules) => {
    const roleId = await addRole(`Limited ${randomUUID()}`, [
      { action: 'manage', subject: 'Student' },
      ...rules,
    ]);
    const member = await addMember(roleId);
    const limitedToken = createInstituteToken({
      sub: member.userId,
      tenantId: inst.tenantId,
      membershipId: member.membershipId,
      roleId,
    });
    const guardian = await addGuardian();

    await refused(newGuardian(), ErrorCode.FORBIDDEN, limitedToken);
    await refused(
      { guardianProfileId: guardian.id, relationship: GuardianRelationship.FATHER },
      ErrorCode.FORBIDDEN,
      limitedToken,
    );
    expect((await create(undefined, limitedToken)).errors).toBeUndefined();
  });

  it('a failing event does not lose the sign-in details', async () => {
    emit.mockImplementation((pattern: string) => {
      if (pattern === EVENT_PATTERNS.STUDENT.admitted) throw new Error('event bus down');
    });

    const res = await create(newGuardian({ email: `kept.${randomUUID()}@example.test` }));

    // The failure itself is not hidden.
    expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.INTERNAL_ERROR);
    expect(welcomes()).toHaveLength(1);
  });

  it('shows the temporary password in no response, audit row or log line', async () => {
    const audit = vi.spyOn(result.app.get(AuditEmitter), 'emit').mockResolvedValue(undefined);
    lines.length = 0;

    const res = await create(
      newGuardian({ email: `secret.${randomUUID()}@example.test`, phone: '9876500003' }),
    );

    const password = welcomes()[0][1].tempPassword;
    expect(password).toMatch(/^\S{20,}$/);
    expect(res.errors).toBeUndefined();
    expect(JSON.stringify(res)).not.toContain(password);
    await vi.waitFor(() => expect(audit).toHaveBeenCalled());
    expect(JSON.stringify(audit.mock.calls)).not.toContain(password);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('')).not.toContain(password);
    audit.mockRestore();
  });

  it('needs create Guardian; without one the same caller still creates a student', async () => {
    await refused(newGuardian(), ErrorCode.FORBIDDEN, clerkToken);
    const guardian = await addGuardian();
    await refused(
      { guardianProfileId: guardian.id, relationship: GuardianRelationship.FATHER },
      ErrorCode.FORBIDDEN,
      clerkToken,
    );

    expect((await create(undefined, clerkToken)).errors).toBeUndefined();
  });

  describe('default roles (ROV-411)', () => {
    // One role of a name per institute: a second test of the same role reuses its member.
    const tokens = new Map<DefaultRole, Promise<string>>();
    const tokenOf = (role: DefaultRole) => {
      const made =
        tokens.get(role) ??
        (async () => {
          const roleId = await addRole(role, DEFAULT_ROLE_ABILITIES[role]);
          const member = await addMember(roleId);
          return createInstituteToken({
            sub: member.userId,
            tenantId: inst.tenantId,
            membershipId: member.membershipId,
            roleId,
          });
        })();
      tokens.set(role, made);
      return made;
    };

    it.each([DefaultRoles.AdminClerk, DefaultRoles.Principal, DefaultRoles.VicePrincipal])(
      '%s adds a new guardian and links an existing one with the student',
      async (role) => {
        const roleToken = await tokenOf(role);
        const existing = await addGuardian();

        const added = await create(newGuardian({ occupation: role }), roleToken);
        const linked = await create(
          { guardianProfileId: existing.id, relationship: GuardianRelationship.FATHER },
          roleToken,
        );

        expect(added.errors).toBeUndefined();
        expect(linked.errors).toBeUndefined();
        assert(added.data && linked.data);
        const [link] = await linksOf(added.data.createStudent.id);
        expect(link).toMatchObject({ relationship: 'MOTHER', isPrimaryContact: true });
        const [guardian] = await asAdmin((tx) =>
          tx
            .select({
              tenantId: guardianProfiles.tenantId,
              occupation: guardianProfiles.occupation,
            })
            .from(guardianProfiles)
            .where(eq(guardianProfiles.id, link.guardianProfileId)),
        );
        expect(guardian).toEqual({ tenantId: inst.tenantId, occupation: role });
        const [student] = await asAdmin((tx) =>
          tx
            .select({ tenantId: studentProfiles.tenantId })
            .from(studentProfiles)
            .where(eq(studentProfiles.id, added.data?.createStudent.id ?? '')),
        );
        expect(student).toEqual({ tenantId: inst.tenantId });
        expect(await linksOf(linked.data.createStudent.id)).toMatchObject([
          { guardianProfileId: existing.id, relationship: 'FATHER' },
        ]);
      },
    );

    const search = (as: string) =>
      gqlRequest<{ listGuardians: Array<{ id: string }> }>(result.httpServer, {
        query: 'query { listGuardians { id } }',
        token: as,
      });

    it('admin_clerk finds a guardian already in the institute (ROV-414)', async () => {
      const existing = await addGuardian();

      const found = await search(await tokenOf(DefaultRoles.AdminClerk));

      expect(found.errors).toBeUndefined();
      expect(found.data?.listGuardians.map((guardian) => guardian.id)).toContain(existing.id);
    });

    it('refuses the guardian search to a role without read Guardian', async () => {
      const found = await search(clerkToken);

      expect(found.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });

    it('refuses a class teacher who sends a guardian, and leaves nothing', async () => {
      const teacherToken = await tokenOf(DefaultRoles.ClassTeacher);
      const existing = await addGuardian();

      await refused(newGuardian(), ErrorCode.FORBIDDEN, teacherToken);
      await refused(
        { guardianProfileId: existing.id, relationship: GuardianRelationship.FATHER },
        ErrorCode.FORBIDDEN,
        teacherToken,
      );
    });
  });

  describe('deleting a guardian at the same moment', () => {
    const remove = (id: string) => {
      const state = { settled: false };
      const answer = gqlRequest(result.httpServer, {
        query: 'mutation ($id: ID!) { deleteGuardian(id: $id) }',
        variables: { id },
        token,
      }).finally(() => {
        state.settled = true;
      });
      return { answer, state };
    };
    const asInstitute = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
      withTenant(result.db, mkInstituteCtx(inst.tenantId, ORIGIN), fn);
    const isLive = async (id: string) => {
      const [row] = await asAdmin((tx) =>
        tx
          .select({ deletedAt: guardianProfiles.deletedAt })
          .from(guardianProfiles)
          .where(eq(guardianProfiles.id, id)),
      );
      return row.deletedAt === null;
    };

    it('waits for an admission with that guardian, then keeps the student’s only guardian', async () => {
      const guardian = await addGuardian();
      const { userId } = await result.app.get(IdentityService).createUser({
        email: `rov203-${randomUUID()}@test.local`,
        username: `rov203-${randomUUID()}`,
        actorId: inst.userId,
        originTenantId: inst.tenantId,
      });

      const pending = await asInstitute(async (tx) => {
        expect(await lockGuardian(tx, guardian.id)).toBe(true);
        const removal = remove(guardian.id);
        await setTimeout(1_500);
        expect(removal.state.settled).toBe(false);
        const admitted = await admitWithGuardian(
          tx,
          {
            tenantId: inst.tenantId,
            userId,
            actorId: inst.userId,
            ...place,
            capacityOverride: () => null,
            tenantProfile: { firstName: { en: 'Zoya' } },
            profile: NEW_PROFILE,
          },
          {
            kind: 'existing',
            guardianProfileId: guardian.id,
            relationship: GuardianRelationship.FATHER,
            isPrimaryContact: true,
          },
        );
        expect(admitted.kind).toBe('ok');
        return removal;
      });

      const res = await pending.answer;
      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.LAST_GUARDIAN_CANNOT_BE_DELETED);
      expect(await isLive(guardian.id)).toBe(true);
    });

    it('two guardians of one student: one of them stays', async () => {
      const [first, second] = [await addGuardian(), await addGuardian()];
      const created = await create({
        guardianProfileId: first.id,
        relationship: GuardianRelationship.FATHER,
      });
      assert(created.data);
      const studentProfileId = created.data.createStudent.id;
      await asAdmin((tx) =>
        tx.insert(studentGuardianLinks).values({
          tenantId: inst.tenantId,
          studentProfileId,
          guardianProfileId: second.id,
          relationship: GuardianRelationship.MOTHER,
          ...BY,
        }),
      );

      // Both deletes are past their first reads before either can decide.
      const removals = await asInstitute(async (tx) => {
        await tx
          .select({ id: studentGuardianLinks.id })
          .from(studentGuardianLinks)
          .where(eq(studentGuardianLinks.studentProfileId, studentProfileId))
          .for('update');
        const both = [remove(first.id), remove(second.id)];
        await setTimeout(1_500);
        expect(both.map(({ state }) => state.settled)).toEqual([false, false]);
        return both;
      });

      const answers = await Promise.all(removals.map(({ answer }) => answer));
      expect(answers.map((res) => res.errors?.[0]?.extensions?.code ?? 'deleted').sort()).toEqual([
        ErrorCode.LAST_GUARDIAN_CANNOT_BE_DELETED,
        'deleted',
      ]);
      expect([await isLive(first.id), await isLive(second.id)].filter(Boolean)).toHaveLength(1);
    });
  });
});
