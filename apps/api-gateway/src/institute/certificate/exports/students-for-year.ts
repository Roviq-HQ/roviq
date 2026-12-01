import { GuardianRelationship, type UserIdentifierType } from '@roviq/common-types';
import {
  academicYearsLive,
  type DrizzleDB,
  guardianProfilesLive,
  sectionsLive,
  standardsLive,
  studentAcademicsLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  tenantUserProfilesLive,
  userIdentifiersLive,
} from '@roviq/database';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';

/**
 * Students with an academic record in the year, with profile, class and section, ordered by
 * class then admission number. Run inside `withTenant`: RLS keeps every joined table to the
 * one institute. `udiseClassCodes` keeps only those classes (UDISE+ codes, Class 9 = 9).
 */
export function studentsInYear(
  tx: DrizzleDB,
  academicYearId: string,
  udiseClassCodes?: readonly number[],
) {
  return tx
    .select({
      id: studentProfilesLive.id,
      userId: studentProfilesLive.userId,
      admissionNumber: studentProfilesLive.admissionNumber,
      admissionDate: studentProfilesLive.admissionDate,
      admissionClass: studentProfilesLive.admissionClass,
      admissionType: studentProfilesLive.admissionType,
      academicStatus: studentProfilesLive.academicStatus,
      socialCategory: studentProfilesLive.socialCategory,
      caste: studentProfilesLive.caste,
      minorityType: studentProfilesLive.minorityType,
      isBpl: studentProfilesLive.isBpl,
      isCwsn: studentProfilesLive.isCwsn,
      cwsnType: studentProfilesLive.cwsnType,
      isRteAdmitted: studentProfilesLive.isRteAdmitted,
      stream: studentProfilesLive.stream,
      firstName: tenantUserProfilesLive.firstName,
      lastName: tenantUserProfilesLive.lastName,
      gender: tenantUserProfilesLive.gender,
      dateOfBirth: tenantUserProfilesLive.dateOfBirth,
      motherTongue: tenantUserProfilesLive.motherTongue,
      rollNumber: studentAcademicsLive.rollNumber,
      standardId: studentAcademicsLive.standardId,
      sectionId: studentAcademicsLive.sectionId,
      standardName: standardsLive.name,
      udiseClassCode: standardsLive.udiseClassCode,
      sectionName: sectionsLive.name,
      mediumOfInstruction: sectionsLive.mediumOfInstruction,
    })
    .from(studentAcademicsLive)
    .innerJoin(
      studentProfilesLive,
      eq(studentProfilesLive.id, studentAcademicsLive.studentProfileId),
    )
    .leftJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, studentProfilesLive.userId),
        eq(tenantUserProfilesLive.tenantId, studentProfilesLive.tenantId),
      ),
    )
    .innerJoin(standardsLive, eq(standardsLive.id, studentAcademicsLive.standardId))
    .leftJoin(sectionsLive, eq(sectionsLive.id, studentAcademicsLive.sectionId))
    .where(
      and(
        eq(studentAcademicsLive.academicYearId, academicYearId),
        udiseClassCodes ? inArray(standardsLive.udiseClassCode, [...udiseClassCodes]) : undefined,
      ),
    )
    .orderBy(asc(standardsLive.numericOrder), asc(studentProfilesLive.admissionNumber));
}

export type StudentYearRow = Awaited<ReturnType<typeof studentsInYear>>[number];

/**
 * Promotion status in the institute's year before the one that starts on `yearStart`, by student
 * profile id. Run inside `withTenant`: RLS keeps it to the one institute.
 */
export async function previousYearStatuses(tx: DrizzleDB, yearStart: string) {
  const [previous] = await tx
    .select({ id: academicYearsLive.id })
    .from(academicYearsLive)
    .where(lt(academicYearsLive.startDate, yearStart))
    .orderBy(desc(academicYearsLive.startDate))
    .limit(1);
  if (!previous) return new Map<string, PreviousYearStatus>();
  const rows = await tx
    .select({
      studentProfileId: studentAcademicsLive.studentProfileId,
      promotionStatus: studentAcademicsLive.promotionStatus,
    })
    .from(studentAcademicsLive)
    .where(eq(studentAcademicsLive.academicYearId, previous.id));
  return new Map(
    rows.map((r): [string, PreviousYearStatus] => [r.studentProfileId, r.promotionStatus]),
  );
}

export type PreviousYearStatus = (typeof studentAcademicsLive.$inferSelect)['promotionStatus'];

/** Guardians linked to this institute's students, with names. Run inside `withTenant`. */
export function guardianNames(tx: DrizzleDB) {
  return tx
    .select({
      studentProfileId: studentGuardianLinksLive.studentProfileId,
      relationship: studentGuardianLinksLive.relationship,
      userId: guardianProfilesLive.userId,
      firstName: tenantUserProfilesLive.firstName,
      lastName: tenantUserProfilesLive.lastName,
    })
    .from(studentGuardianLinksLive)
    .innerJoin(
      guardianProfilesLive,
      eq(studentGuardianLinksLive.guardianProfileId, guardianProfilesLive.id),
    )
    .innerJoin(
      tenantUserProfilesLive,
      and(
        eq(tenantUserProfilesLive.userId, guardianProfilesLive.userId),
        eq(tenantUserProfilesLive.tenantId, guardianProfilesLive.tenantId),
      ),
    );
}

export type GuardianNameRow = Awaited<ReturnType<typeof guardianNames>>[number];

/**
 * Identifiers of the given types. Run inside `withTenant`: RLS returns only numbers this
 * institute recorded. Never ask for AADHAAR or PAN here.
 */
export function personIdentifiers(
  tx: DrizzleDB,
  types: readonly Exclude<UserIdentifierType, 'AADHAAR' | 'PAN'>[],
) {
  return tx
    .select({
      userId: userIdentifiersLive.userId,
      type: userIdentifiersLive.type,
      valuePlain: userIdentifiersLive.valuePlain,
      valueMasked: userIdentifiersLive.valueMasked,
    })
    .from(userIdentifiersLive)
    .where(inArray(userIdentifiersLive.type, [...types]));
}

export type PersonIdentifierRow = Awaited<ReturnType<typeof personIdentifiers>>[number];

/** Father (or legal guardian) and mother of a student, from the institute's guardian links. */
export function parentsOf(links: readonly GuardianNameRow[]): {
  father: GuardianNameRow | null;
  mother: GuardianNameRow | null;
} {
  return {
    father:
      links.find(
        (g) =>
          g.relationship === GuardianRelationship.FATHER ||
          g.relationship === GuardianRelationship.LEGAL_GUARDIAN,
      ) ?? null,
    mother: links.find((g) => g.relationship === GuardianRelationship.MOTHER) ?? null,
  };
}
