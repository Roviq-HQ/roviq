// libs/database/src/seed/e2e/students.ts
import { hash } from '@node-rs/argon2';
import { DefaultRoles } from '@roviq/common-types';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  authProviders,
  memberships,
  roles,
  SYSTEM_USER_ID,
  sections,
  studentAcademics,
  studentProfiles,
  userProfiles,
  users,
} from '../../index.ts';
import type { DrizzleDB } from '../../providers.ts';
import { SEED_ADMISSIONS, SEED_CREDENTIALS } from '../fixtures.ts';
import { SEED_IDS } from '../ids.ts';
import { seedTenantUserProfile } from '../tenant-user-profile.ts';

// Seeded people own their addresses: their email can identify them when a role is granted.
const SEED_EMAIL_VERIFIED_AT = new Date('2026-01-01T00:00:00Z');

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

interface StudentFixture {
  userId: string;
  membershipId: string;
  profileId: string;
  academicId: string;
  username: string;
  email: string;
  firstName: { en: string; hi: string };
  lastName: { en: string; hi: string };
  admissionNumber: string;
  admissionDate: string;
  academicStatus: 'ENROLLED' | 'GRADUATED' | 'TRANSFERRED_OUT';
  socialCategory: 'GENERAL' | 'OBC' | 'SC' | 'ST';
  isRteAdmitted: boolean;
}

export async function seedE2eStudents(
  tx: DrizzleDB,
  instituteId: string,
  academicYearId: string,
): Promise<void> {
  const studentRoleRows = await tx
    .select({ id: roles.id })
    .from(roles)
    .where(
      and(
        sql`${roles.tenantId} = ${instituteId}::uuid`,
        sql`${roles.name}->>'en' = ${DefaultRoles.Student}`,
        isNull(roles.deletedAt),
      ),
    )
    .limit(1);
  const studentRoleId = studentRoleRows[0]?.id;
  if (!studentRoleId) {
    throw new Error(`student role not found for institute ${instituteId} — run demo seed first`);
  }

  // Class 5-A is a stable Institute-1 section across both NEP and Traditional configs.
  const sectionRows = await tx
    .select({ id: sections.id, standardId: sections.standardId })
    .from(sections)
    .where(
      and(
        eq(sections.tenantId, instituteId),
        eq(sections.academicYearId, academicYearId),
        sql`${sections.displayLabel} = 'Class 5-A'`,
        isNull(sections.deletedAt),
      ),
    )
    .limit(1);
  const section = sectionRows[0];
  if (!section) {
    throw new Error('Section "Class 5-A" not found — run demo seed first');
  }

  const fixtures: StudentFixture[] = [
    {
      userId: SEED_IDS.USER_STUDENT_2,
      membershipId: SEED_IDS.MEMBERSHIP_STUDENT_2,
      profileId: SEED_IDS.STUDENT_PROFILE_2,
      academicId: SEED_IDS.STUDENT_ACADEMIC_2,
      username: SEED_CREDENTIALS.STUDENT_2.username,
      email: 'student2@svm-ggn.edu.in',
      firstName: { en: 'Priya', hi: 'प्रिया' },
      lastName: { en: 'Patel', hi: 'पटेल' },
      admissionNumber: SEED_ADMISSIONS.STUDENT_2.admissionNumber,
      admissionDate: SEED_ADMISSIONS.STUDENT_2.admissionDate,
      academicStatus: 'ENROLLED',
      socialCategory: 'OBC',
      isRteAdmitted: false,
    },
    {
      userId: SEED_IDS.USER_STUDENT_3,
      membershipId: SEED_IDS.MEMBERSHIP_STUDENT_3,
      profileId: SEED_IDS.STUDENT_PROFILE_3,
      academicId: SEED_IDS.STUDENT_ACADEMIC_3,
      username: SEED_CREDENTIALS.STUDENT_3.username,
      email: 'student3@svm-ggn.edu.in',
      firstName: { en: 'Rahul', hi: 'राहुल' },
      lastName: { en: 'Verma', hi: 'वर्मा' },
      admissionNumber: SEED_ADMISSIONS.STUDENT_3.admissionNumber,
      admissionDate: SEED_ADMISSIONS.STUDENT_3.admissionDate,
      academicStatus: 'ENROLLED',
      socialCategory: 'SC',
      isRteAdmitted: true,
    },
    {
      userId: SEED_IDS.USER_STUDENT_4,
      membershipId: SEED_IDS.MEMBERSHIP_STUDENT_4,
      profileId: SEED_IDS.STUDENT_PROFILE_4,
      academicId: SEED_IDS.STUDENT_ACADEMIC_4,
      username: SEED_CREDENTIALS.STUDENT_4.username,
      email: 'student4@svm-ggn.edu.in',
      firstName: { en: 'Kavya', hi: 'काव्या' },
      lastName: { en: 'Singh', hi: 'सिंह' },
      admissionNumber: SEED_ADMISSIONS.STUDENT_4.admissionNumber,
      admissionDate: SEED_ADMISSIONS.STUDENT_4.admissionDate,
      academicStatus: 'GRADUATED',
      socialCategory: 'GENERAL',
      isRteAdmitted: false,
    },
    {
      userId: SEED_IDS.USER_STUDENT_5,
      membershipId: SEED_IDS.MEMBERSHIP_STUDENT_5,
      profileId: SEED_IDS.STUDENT_PROFILE_5,
      academicId: SEED_IDS.STUDENT_ACADEMIC_5,
      username: SEED_CREDENTIALS.STUDENT_5.username,
      email: 'student5@svm-ggn.edu.in',
      firstName: { en: 'Amit', hi: 'अमित' },
      lastName: { en: 'Kumar', hi: 'कुमार' },
      admissionNumber: SEED_ADMISSIONS.STUDENT_5.admissionNumber,
      admissionDate: SEED_ADMISSIONS.STUDENT_5.admissionDate,
      academicStatus: 'TRANSFERRED_OUT',
      socialCategory: 'ST',
      isRteAdmitted: false,
    },
  ];

  const studentPassword = await hash(SEED_CREDENTIALS.STUDENT_2.password);

  await tx
    .insert(users)
    .values(
      fixtures.map((s) => ({
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        id: s.userId,
        username: s.username,
        email: s.email,
        passwordHash: studentPassword,
        emailVerifiedAt: SEED_EMAIL_VERIFIED_AT,
      })),
    )
    .onConflictDoNothing({ target: users.id });

  await tx
    .insert(userProfiles)
    .values(
      fixtures.map((s) => ({
        userId: s.userId,
        firstName: s.firstName,
        lastName: s.lastName,
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
      })),
    )
    .onConflictDoNothing();
  for (const s of fixtures) {
    await seedTenantUserProfile(tx, {
      tenantId: instituteId,
      userId: s.userId,
      firstName: s.firstName,
      lastName: s.lastName,
    });
  }

  await tx
    .insert(memberships)
    .values(
      fixtures.map((s) => ({
        id: s.membershipId,
        userId: s.userId,
        tenantId: instituteId,
        roleId: studentRoleId,
        ...BY,
      })),
    )
    .onConflictDoNothing({ target: memberships.id });

  await tx
    .insert(authProviders)
    .values(
      fixtures.map((s) => ({
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
        userId: s.userId,
        provider: 'password',
        providerUserId: s.userId,
      })),
    )
    .onConflictDoNothing();

  await tx
    .insert(studentProfiles)
    .values(
      fixtures.map((s) => ({
        id: s.profileId,
        userId: s.userId,
        membershipId: s.membershipId,
        tenantId: instituteId,
        admissionNumber: s.admissionNumber,
        admissionDate: s.admissionDate,
        admissionType: 'NEW' as const,
        academicStatus: s.academicStatus,
        socialCategory: s.socialCategory,
        isRteAdmitted: s.isRteAdmitted,
        ...BY,
      })),
    )
    .onConflictDoUpdate({
      target: studentProfiles.id,
      // The seed owns these rows: a re-run brings their numbers in line with the series.
      set: {
        admissionNumber: sql`excluded.admission_number`,
        admissionDate: sql`excluded.admission_date`,
      },
    });

  await tx
    .insert(studentAcademics)
    .values(
      fixtures.map((s) => ({
        id: s.academicId,
        studentProfileId: s.profileId,
        academicYearId,
        standardId: section.standardId,
        sectionId: section.id,
        tenantId: instituteId,
        ...BY,
      })),
    )
    .onConflictDoNothing({ target: studentAcademics.id });
}
