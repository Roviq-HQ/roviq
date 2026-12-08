import { randomUUID } from 'node:crypto';
import {
  type AcademicStatus,
  AdmissionType,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  type ErasurePolicy,
  type ErasureRows,
  RECOMMENDED_ERASURE_ROWS,
  SocialCategory,
} from '@roviq/common-types';
import {
  type DrizzleDB,
  dataErasureRequests,
  guardianProfiles,
  impersonationSessions,
  instituteConfigs,
  memberships,
  mkAdminCtx,
  mkInstituteCtx,
  roles,
  SYSTEM_USER_ID,
  studentGuardianLinks,
  studentProfiles,
  tenantUserProfiles,
  userProfiles,
  users,
  withAdmin,
  withTenant,
} from '@roviq/database';
import {
  createImpersonationToken,
  createInstituteToken,
  type TestInstitute,
} from '@roviq/testing/integration';
import { eq, sql } from 'drizzle-orm';
import { SEED_IDS } from '../../../../../../e2e/shared/seed-fixtures.ts';
import { tallyErasure } from '../repositories/erasure-tally.ts';

export const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

export interface Member {
  userId: string;
  membershipId: string;
  roleId: string;
  token: string;
}

export interface Child {
  id: string;
  userId: string;
  membershipId: string;
  token: string;
}

export interface Family extends Member {
  guardianProfileId: string;
  child: Child;
}

/** Institutes, members and families for the erasure specs. */
export function erasureFixtures(database: () => DrizzleDB) {
  const asAdmin = <T>(fn: (tx: DrizzleDB) => Promise<T>) =>
    withAdmin(database(), mkAdminCtx('test:data-erasure'), fn);

  const tokenOf = (inst: TestInstitute) =>
    createInstituteToken({
      sub: inst.userId,
      tenantId: inst.tenantId,
      membershipId: inst.membershipId,
      roleId: inst.roleId,
    });

  const role = (
    inst: TestInstitute,
    abilities: (typeof DEFAULT_ROLE_ABILITIES)[DefaultRole],
  ): Promise<string> =>
    asAdmin(async (tx) => {
      const [row] = await tx
        .insert(roles)
        .values({
          tenantId: inst.tenantId,
          name: { en: `Erasure ${randomUUID().slice(0, 8)}` },
          abilities,
          ...BY,
        })
        .returning({ id: roles.id });
      return row.id;
    });

  const person = (firstName: string): Promise<string> =>
    asAdmin(async (tx) => {
      const name = `erase_${randomUUID().slice(0, 12)}`;
      const [user] = await tx
        .insert(users)
        .values({ email: `${name}@test.local`, username: name, passwordHash: 'not-a-hash', ...BY })
        .returning({ id: users.id });
      await tx
        .insert(userProfiles)
        .values({ userId: user.id, firstName: { en: firstName }, ...BY });
      return user.id;
    });

  /** A membership of the person, with the institute's own profile of them. */
  const join = (inst: TestInstitute, userId: string, roleId: string, firstName = 'Member') =>
    asAdmin(async (tx): Promise<Member> => {
      const [membership] = await tx
        .insert(memberships)
        .values({ userId, roleId, tenantId: inst.tenantId, abilities: [], ...BY })
        .returning({ id: memberships.id });
      await tx
        .insert(tenantUserProfiles)
        .values({ userId, tenantId: inst.tenantId, firstName: { en: firstName }, ...BY })
        .onConflictDoNothing();
      return {
        userId,
        membershipId: membership.id,
        roleId,
        token: createInstituteToken({
          sub: userId,
          tenantId: inst.tenantId,
          membershipId: membership.id,
          roleId,
        }),
      };
    });

  const member = async (inst: TestInstitute, name: DefaultRole): Promise<Member> =>
    join(inst, await person(name), await role(inst, DEFAULT_ROLE_ABILITIES[name]), name);

  /** The person studies in the institute, whatever they are elsewhere. */
  const enrol = async (
    inst: TestInstitute,
    userId: string,
    academicStatus: AcademicStatus = 'ENROLLED',
    firstName = 'Child',
  ): Promise<Child> => {
    const as = await join(
      inst,
      userId,
      await role(inst, DEFAULT_ROLE_ABILITIES.student),
      firstName,
    );
    const id = await asAdmin(async (tx) => {
      const [row] = await tx
        .insert(studentProfiles)
        .values({
          tenantId: inst.tenantId,
          userId: as.userId,
          membershipId: as.membershipId,
          admissionNumber: `ERA-${randomUUID().slice(0, 8)}`,
          admissionDate: '2025-04-01',
          admissionType: AdmissionType.NEW,
          academicStatus,
          socialCategory: SocialCategory.GENERAL,
          ...BY,
        })
        .returning({ id: studentProfiles.id });
      return row.id;
    });
    return { id, userId: as.userId, membershipId: as.membershipId, token: as.token };
  };

  const student = async (
    inst: TestInstitute,
    academicStatus: AcademicStatus = 'ENROLLED',
    firstName = 'Child',
  ): Promise<Child> => enrol(inst, await person(firstName), academicStatus, firstName);

  const link = (inst: TestInstitute, studentProfileId: string, guardianProfileId: string) =>
    asAdmin((tx) =>
      tx.insert(studentGuardianLinks).values({
        tenantId: inst.tenantId,
        studentProfileId,
        guardianProfileId,
        relationship: 'MOTHER',
        ...BY,
      }),
    );

  const guardian = async (inst: TestInstitute, children: string[]) => {
    const as = await member(inst, 'parent');
    const guardianProfileId = await asAdmin(async (tx) => {
      const [row] = await tx
        .insert(guardianProfiles)
        .values({
          tenantId: inst.tenantId,
          userId: as.userId,
          membershipId: as.membershipId,
          occupation: 'Engineer',
          organization: 'Works',
          designation: 'Lead',
          annualIncome: 30000000n,
          educationLevel: 'GRADUATE',
          ...BY,
        })
        .returning({ id: guardianProfiles.id });
      return row.id;
    });
    for (const child of children) await link(inst, child, guardianProfileId);
    return { ...as, guardianProfileId };
  };

  const family = async (
    inst: TestInstitute,
    academicStatus: AcademicStatus = 'ENROLLED',
  ): Promise<Family> => {
    const child = await student(inst, academicStatus);
    return { ...(await guardian(inst, [child.id])), child };
  };

  const setPolicy = async (
    inst: TestInstitute,
    rows: ErasureRows | null = RECOMMENDED_ERASURE_ROWS,
    version = 1,
  ): Promise<void> => {
    const erasurePolicy: ErasurePolicy | null = rows && {
      version,
      rows,
      savedAt: new Date().toISOString(),
      savedByMembershipId: inst.membershipId,
    };
    await asAdmin((tx) =>
      tx
        .insert(instituteConfigs)
        .values({ tenantId: inst.tenantId, erasurePolicy, ...BY })
        .onConflictDoUpdate({
          target: instituteConfigs.tenantId,
          targetWhere: sql`${instituteConfigs.deletedAt} IS NULL`,
          set: { erasurePolicy },
        }),
    );
  };

  const requestRow = async (id: string) => {
    const [row] = await asAdmin((tx) =>
      tx
        .select({
          status: dataErasureRequests.status,
          note: dataErasureRequests.note,
          channel: dataErasureRequests.channel,
          studentState: dataErasureRequests.studentState,
          policyVersion: dataErasureRequests.policyVersion,
          eraseItems: dataErasureRequests.eraseItems,
          report: dataErasureRequests.report,
          pendingFileIds: dataErasureRequests.pendingFileIds,
          failureCode: dataErasureRequests.failureCode,
          rejectionReason: dataErasureRequests.rejectionReason,
          decidedBy: dataErasureRequests.decidedByMembershipId,
          guardianProfileId: dataErasureRequests.guardianProfileId,
          version: dataErasureRequests.version,
        })
        .from(dataErasureRequests)
        .where(eq(dataErasureRequests.id, id)),
    );
    if (!row) throw new Error('no such request');
    return row;
  };

  /** What erasing every row of the student would do now, as the preview counts it. */
  const tally = (inst: TestInstitute, child: Child, guardianProfileId: string | null) =>
    withTenant(database(), mkInstituteCtx(inst.tenantId, 'test:data-erasure'), (tx) =>
      tallyErasure(tx, {
        tenantId: inst.tenantId,
        studentProfileId: child.id,
        userId: child.userId,
        membershipId: child.membershipId,
        guardianProfileId,
      }),
    );

  const impersonate = async (
    inst: TestInstitute,
    target: Pick<Member, 'userId' | 'membershipId' | 'roleId'>,
    readOnly = false,
  ): Promise<string> => {
    const [session] = await asAdmin((tx) =>
      tx
        .insert(impersonationSessions)
        .values({
          impersonatorId: SEED_IDS.USER_ADMIN,
          impersonatorScope: 'platform',
          targetUserId: target.userId,
          targetTenantId: inst.tenantId,
          reason: 'Test of erasure requests',
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        })
        .returning({ id: impersonationSessions.id }),
    );
    return createImpersonationToken({
      sub: target.userId,
      tenantId: inst.tenantId,
      membershipId: target.membershipId,
      roleId: target.roleId,
      impersonatorId: SEED_IDS.USER_ADMIN,
      impersonationSessionId: session.id,
      readOnly,
    });
  };

  return {
    asAdmin,
    tokenOf,
    role,
    person,
    join,
    member,
    enrol,
    student,
    link,
    guardian,
    family,
    setPolicy,
    requestRow,
    tally,
    impersonate,
  };
}
