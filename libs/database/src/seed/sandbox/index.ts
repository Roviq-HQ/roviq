// The sandbox institute behind `pnpm sandbox:create` (#698). Each run is one transaction on the
// built-in reseller; the institute's own rows are written as the institute (roviq_app, RLS in
// force), the accounts and memberships as the platform. The institute is a test institute
// (`is_demo`): never billed, left out of the institute counts, and its messages reach only the
// notification service's allow-list.

import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { type DefaultRole, DefaultRoles, INSTITUTE_STATE_MACHINE } from '@roviq/common-types';
import { and, eq, inArray, isNull, notInArray, or } from 'drizzle-orm';
import { ROVIQ_DIRECT_RESELLER_ID, SYSTEM_USER_ID } from '../../constants.ts';
import type { DrizzleDB } from '../../providers.ts';
import {
  guardianProfiles,
  institutes,
  institutesLive,
  memberships,
  membershipsLive,
  phoneNumbers,
  refreshTokens,
  staffProfiles,
  studentAcademics,
  studentGuardianLinks,
  studentProfiles,
  users,
  usersLive,
} from '../../schema/index.ts';
import { mkAdminCtx, mkInstituteCtx, withAdmin, withTenant } from '../../tenant-db.ts';
import { seedAdmissionSequences } from '../admission-sequences.ts';
import type { SeedAdmission } from '../fixtures.ts';
import {
  admissionOf,
  insertAccount,
  insertTimetable,
  type ReviewSection,
  type ReviewYear,
  readSections,
  reviewSubjectIds,
  roleId,
  seedReviewAcademics,
  setUpInstitute,
} from '../review/index.ts';
import { seedTenantUserProfile } from '../tenant-user-profile.ts';
import {
  SANDBOX_ADMISSION_NUMBER_CONFIG,
  SANDBOX_EMAIL_DOMAIN,
  SANDBOX_NAME,
  SANDBOX_ROLES,
  SANDBOX_STAFF_ROLES,
  SANDBOX_STUDENTS_PER_SECTION,
  type SandboxInstituteKey,
  sandboxFamilyName,
  sandboxGuardianPhone,
  sandboxStaffName,
  sandboxUsername,
} from './data.ts';

export { SANDBOX_INSTITUTE, type SandboxInstituteKey } from './data.ts';

const ORIGIN = 'seeder:sandbox-institute';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

/** A refusal the operator can act on; its message holds no secret. */
export class SandboxInstituteError extends Error {}

export type SeedSandboxResult = { kind: 'created'; instituteId: string } | { kind: 'exists' };

/** One account per default role, by role. */
type Accounts = Map<DefaultRole, string>;

/** Whether an institute holds the sandbox's slug, deleted or not. */
export async function sandboxInstituteExists(
  db: DrizzleDB,
  key: SandboxInstituteKey,
): Promise<boolean> {
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const rows = await tx
      .select({ id: institutes.id })
      .from(institutes) // allow-base-read: a deleted institute still holds the slug
      .where(eq(institutes.slug, key.slug))
      .limit(1);
    return rows.length > 0;
  });
}

/**
 * Creates the sandbox institute with one account per default role, all with `password`, or does
 * nothing when the institute exists. `today` (YYYY-MM-DD) places the academic year.
 */
export async function seedSandboxInstitute(
  db: DrizzleDB,
  key: SandboxInstituteKey,
  password: string,
  today: string,
): Promise<SeedSandboxResult> {
  const passwordHash = await hash(password);
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const tenantId = await insertSandboxInstitute(tx, key);
    if (tenantId === null) {
      const [held] = await tx
        .select({ id: institutes.id })
        .from(institutes) // allow-base-read: a deleted institute still holds the slug
        .where(eq(institutes.slug, key.slug))
        .limit(1);
      if (held) return { kind: 'exists' };
      throw new SandboxInstituteError(
        `Another institute holds the code "${key.code}"; the sandbox institute was not created`,
      );
    }

    const usernames = SANDBOX_ROLES.map((role) => sandboxUsername(key.usernamePrefix, role));
    const [taken] = await tx
      .select({ username: users.username })
      .from(users) // allow-base-read: a deleted account still holds its username and e-mail
      .where(or(inArray(users.username, usernames), inArray(users.email, usernames.map(emailOf))))
      .limit(1);
    if (taken) throw new SandboxInstituteError(`The username "${taken.username}" is already taken`);

    const accounts: Accounts = new Map();
    for (const role of SANDBOX_ROLES) {
      const username = sandboxUsername(key.usernamePrefix, role);
      accounts.set(
        role,
        await insertAccount(tx, tenantId, {
          username,
          email: emailOf(username),
          passwordHash,
          mustChangePassword: false,
          name: sandboxStaffName(role),
        }),
      );
    }
    await buildSandbox(tx, key, tenantId, accounts, today);
    return { kind: 'created', instituteId: tenantId };
  });
}

/**
 * Starts the sandbox again. The live sandbox institute is soft-deleted with its memberships, the
 * people it made up and their numbers, and its sessions end; its slug is given up so a new one
 * takes it, and a new sandbox is built for the same sign-in accounts, whose passwords stay.
 * Refuses unless the institute holding the slug is the sandbox: a test institute of the built-in
 * reseller with the sandbox's code, whose accounts are its own.
 */
export async function resetSandboxInstitute(
  db: DrizzleDB,
  key: SandboxInstituteKey,
  today: string,
): Promise<{ instituteId: string; retiredId: string }> {
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const [old] = await tx
      .select({
        id: institutesLive.id,
        code: institutesLive.code,
        isDemo: institutesLive.isDemo,
        resellerId: institutesLive.resellerId,
      })
      .from(institutesLive)
      .where(eq(institutesLive.slug, key.slug))
      .limit(1);
    if (!old) {
      throw new SandboxInstituteError(
        'There is no sandbox institute; run sandbox:create without --reset to create it.',
      );
    }
    if (!old.isDemo || old.resellerId !== ROVIQ_DIRECT_RESELLER_ID || old.code !== key.code) {
      throw new SandboxInstituteError(
        `The institute "${key.slug}" is not the sandbox institute; nothing changed.`,
      );
    }

    const accounts = await sandboxAccounts(tx, key, old.id);
    const kept = [...accounts.values()];
    const now = new Date();
    const deleted = { deletedAt: now, deletedBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

    // People the sandbox made: its own accounts other than the sign-in ones.
    const madeUp = (
      await tx
        .select({ id: users.id })
        .from(users) // allow-base-read: origin_tenant_id is not on users_live
        .where(
          and(
            eq(users.originTenantId, old.id),
            isNull(users.deletedAt),
            notInArray(users.id, kept),
          ),
        )
    ).map((row) => row.id);
    if (madeUp.length > 0) {
      await tx
        .update(phoneNumbers)
        .set(deleted)
        .where(and(inArray(phoneNumbers.userId, madeUp), isNull(phoneNumbers.deletedAt)));
      await tx
        .update(users)
        .set(deleted)
        .where(and(inArray(users.id, madeUp), isNull(users.deletedAt)));
    }
    await tx
      .update(memberships)
      .set(deleted)
      .where(and(eq(memberships.tenantId, old.id), isNull(memberships.deletedAt)));
    await tx
      .update(refreshTokens)
      .set({ revokedAt: now, revokedReason: 'ADMIN_REVOKED' })
      .where(and(eq(refreshTokens.tenantId, old.id), isNull(refreshTokens.revokedAt)));
    // The slug is unique over deleted rows too; the code only over live ones.
    await tx
      .update(institutes)
      .set({ ...deleted, slug: `${key.slug}-retired-${old.id.slice(-12)}` })
      .where(eq(institutes.id, old.id));

    const tenantId = await insertSandboxInstitute(tx, key);
    if (tenantId === null) {
      throw new SandboxInstituteError(`The code "${key.code}" is held by another institute`);
    }
    await buildSandbox(tx, key, tenantId, accounts, today);
    return { instituteId: tenantId, retiredId: old.id };
  });
}

/** Null when the slug or the code is taken. */
async function insertSandboxInstitute(
  tx: DrizzleDB,
  key: SandboxInstituteKey,
): Promise<string | null> {
  INSTITUTE_STATE_MACHINE.assertTransition('PENDING', 'ACTIVE');
  const [institute] = await tx
    .insert(institutes)
    .values({
      name: SANDBOX_NAME,
      slug: key.slug,
      code: key.code,
      type: 'SCHOOL',
      structureFramework: 'NEP',
      // Setup below is complete before the transaction commits; nobody sees it half made.
      status: 'ACTIVE',
      setupStatus: 'COMPLETED',
      // The test-institute mark: no billing, no counts, messages to the allow-list only.
      isDemo: true,
      resellerId: ROVIQ_DIRECT_RESELLER_ID,
      departments: ['UPPER_PRIMARY'],
      supportedLocales: ['en', 'hi'],
      defaultLocale: 'en',
      ...BY,
    })
    .onConflictDoNothing()
    .returning({ id: institutes.id });
  return institute?.id ?? null;
}

/** The sign-in accounts by role; each must be a live member of the sandbox being reset. */
async function sandboxAccounts(
  tx: DrizzleDB,
  key: SandboxInstituteKey,
  tenantId: string,
): Promise<Accounts> {
  const usernames = new Map(
    SANDBOX_ROLES.map((role) => [sandboxUsername(key.usernamePrefix, role), role]),
  );
  const rows = await tx
    .selectDistinct({ id: usersLive.id, username: usersLive.username })
    .from(usersLive)
    .innerJoin(membershipsLive, eq(membershipsLive.userId, usersLive.id))
    .where(
      and(
        inArray(usersLive.username, [...usernames.keys()]),
        eq(membershipsLive.tenantId, tenantId),
      ),
    );
  const accounts: Accounts = new Map();
  for (const row of rows) {
    const role = usernames.get(row.username);
    if (role) accounts.set(role, row.id);
  }
  const missing = [...usernames].filter(([, role]) => !accounts.has(role)).map(([name]) => name);
  if (missing.length > 0) {
    throw new SandboxInstituteError(
      `The sandbox institute has no account ${missing.join(', ')}; nothing changed.`,
    );
  }
  return accounts;
}

function emailOf(username: string): string {
  return `${username}@${SANDBOX_EMAIL_DOMAIN}`;
}

interface Family {
  section: ReviewSection;
  seat: number;
  studentUserId: string;
  guardianUserId: string;
  studentMembershipId: string;
  guardianMembershipId: string;
}

/** Everything inside the sandbox institute, for the given sign-in accounts. */
async function buildSandbox(
  tx: DrizzleDB,
  key: SandboxInstituteKey,
  tenantId: string,
  accounts: Accounts,
  today: string,
): Promise<void> {
  const account = (role: DefaultRole) => {
    const id = accounts.get(role);
    if (!id) throw new Error(`No sandbox account for ${role}`);
    return id;
  };
  await setUpInstitute(tx, tenantId, {
    admissionNumberConfig: SANDBOX_ADMISSION_NUMBER_CONFIG,
    whatsappEnabled: true,
  });
  const year = await seedReviewAcademics(tx, tenantId, today, 'Sandbox Institute (NEP)');
  const sections = await readSections(tx, tenantId, year.id);

  // Memberships as the platform: after a reset the sign-in accounts were made by the old sandbox,
  // and the institute role may add only a person it created.
  const staff = new Map<DefaultRole, string>();
  for (const role of SANDBOX_STAFF_ROLES) {
    staff.set(role, await insertMembership(tx, tenantId, account(role), role));
  }
  const families = await insertFamilies(tx, key, tenantId, sections, {
    student: account(DefaultRoles.Student),
    guardian: account(DefaultRoles.Parent),
  });

  const admissions = await withTenant(tx, mkInstituteCtx(tenantId, ORIGIN), async (itx) => {
    for (const [index, [role, membershipId]] of [...staff].entries()) {
      await insertStaffProfile(itx, tenantId, account(role), membershipId, role, { index, year });
    }
    const admitted = await enrolFamilies(itx, tenantId, year, families);
    const classTeacher = staff.get(DefaultRoles.ClassTeacher);
    if (!classTeacher) throw new Error('No sandbox class teacher');
    await insertTimetable(itx, tenantId, year, sections, classTeacher, await reviewSubjectIds(itx));
    return admitted;
  });
  // Its own wrapper: the role set inside withTenant lasts to the end of the outer transaction.
  await withAdmin(tx, mkAdminCtx(ORIGIN), (atx) =>
    seedAdmissionSequences(atx, tenantId, SANDBOX_ADMISSION_NUMBER_CONFIG, admissions),
  );
}

async function insertMembership(
  tx: DrizzleDB,
  tenantId: string,
  userId: string,
  role: DefaultRole,
): Promise<string> {
  const [membership] = await tx
    .insert(memberships)
    .values({ userId, tenantId, roleId: await roleId(tx, tenantId, role), ...BY })
    .returning({ id: memberships.id });
  return membership.id;
}

/**
 * A student and a guardian per seat. The first family is the sign-in student and guardian; the
 * others cannot sign in: each holds the hash of a random password that is thrown away. Usernames
 * carry a batch tag, as a reset keeps the earlier ones taken.
 */
async function insertFamilies(
  tx: DrizzleDB,
  key: SandboxInstituteKey,
  tenantId: string,
  sections: ReviewSection[],
  signIn: { student: string; guardian: string },
): Promise<Family[]> {
  const batch = randomBytes(3).toString('hex');
  const families: Family[] = [];
  let n = 0;
  for (const section of sections) {
    for (let seat = 1; seat <= SANDBOX_STUDENTS_PER_SECTION; seat++) {
      n += 1;
      const label = `${section.label}-${String(seat).padStart(2, '0')}`;
      const handle = `${key.usernamePrefix}-${batch}-${label.toLowerCase()}`;
      const first = n === 1;
      const studentUserId = first
        ? signIn.student
        : await madeUpAccount(tx, tenantId, handle, sandboxFamilyName('Student', label));
      const guardianUserId = first
        ? signIn.guardian
        : await madeUpAccount(tx, tenantId, `${handle}-g`, sandboxFamilyName('Guardian', label));
      const phone = sandboxGuardianPhone(n);
      await tx
        .insert(phoneNumbers)
        .values({ userId: guardianUserId, ...phone, isPrimary: true, ...BY })
        .onConflictDoNothing();
      families.push({
        section,
        seat,
        studentUserId,
        guardianUserId,
        studentMembershipId: await insertMembership(
          tx,
          tenantId,
          studentUserId,
          DefaultRoles.Student,
        ),
        guardianMembershipId: await insertMembership(
          tx,
          tenantId,
          guardianUserId,
          DefaultRoles.Parent,
        ),
      });
    }
  }
  return families;
}

async function madeUpAccount(
  tx: DrizzleDB,
  tenantId: string,
  username: string,
  name: ReturnType<typeof sandboxFamilyName>,
): Promise<string> {
  return insertAccount(tx, tenantId, {
    username,
    email: emailOf(username),
    passwordHash: await hash(randomBytes(24).toString('base64url')),
    mustChangePassword: true,
    name,
  });
}

async function insertStaffProfile(
  tx: DrizzleDB,
  tenantId: string,
  userId: string,
  membershipId: string,
  role: DefaultRole,
  at: { index: number; year: ReviewYear },
): Promise<void> {
  await seedTenantUserProfile(tx, { tenantId, userId, ...sandboxStaffName(role) });
  await tx.insert(staffProfiles).values({
    userId,
    membershipId,
    tenantId,
    employeeId: `SBX/STAFF/${String(at.index + 1).padStart(3, '0')}`,
    designation: sandboxStaffName(role).lastName.en,
    employmentType: 'REGULAR',
    // Not in the future (the staff service's rule).
    dateOfJoining: at.year.startDate,
    isClassTeacher: role === DefaultRoles.ClassTeacher,
    ...BY,
  });
}

/** Profile copies, student profile, enrolment, guardian profile and link, as admission writes. */
async function enrolFamilies(
  tx: DrizzleDB,
  tenantId: string,
  year: ReviewYear,
  families: Family[],
): Promise<SeedAdmission[]> {
  const admissions: SeedAdmission[] = [];
  for (const [index, family] of families.entries()) {
    const { section, seat } = family;
    const label = `${section.label}-${String(seat).padStart(2, '0')}`;
    await seedTenantUserProfile(tx, {
      tenantId,
      userId: family.studentUserId,
      ...sandboxFamilyName('Student', label),
      gender: seat % 2 === 0 ? 'FEMALE' : 'MALE',
    });
    await seedTenantUserProfile(tx, {
      tenantId,
      userId: family.guardianUserId,
      ...sandboxFamilyName('Guardian', label),
    });
    const admission = admissionOf(
      section,
      index + 1,
      year.startDate,
      SANDBOX_ADMISSION_NUMBER_CONFIG,
    );
    const [profile] = await tx
      .insert(studentProfiles)
      .values({
        userId: family.studentUserId,
        membershipId: family.studentMembershipId,
        tenantId,
        admissionNumber: admission.admissionNumber,
        admissionDate: admission.admissionDate,
        admissionClass: section.standardName,
        ...BY,
      })
      .returning({ id: studentProfiles.id });
    await tx.insert(studentAcademics).values({
      studentProfileId: profile.id,
      academicYearId: year.id,
      standardId: section.standardId,
      sectionId: section.id,
      rollNumber: String(seat),
      tenantId,
      ...BY,
    });
    const [guardian] = await tx
      .insert(guardianProfiles)
      .values({
        userId: family.guardianUserId,
        membershipId: family.guardianMembershipId,
        tenantId,
        ...BY,
      })
      .returning({ id: guardianProfiles.id });
    await tx.insert(studentGuardianLinks).values({
      tenantId,
      studentProfileId: profile.id,
      guardianProfileId: guardian.id,
      relationship: 'MOTHER',
      isPrimaryContact: true,
      isEmergencyContact: true,
      ...BY,
    });
    admissions.push(admission);
  }
  return admissions;
}
