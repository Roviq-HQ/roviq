/**
 * Activities of the TC workflows (ROV-161, ROV-274, PRD §5.1-5.2).
 *
 * Each activity is idempotent. DrizzleDB + EventBusService injected via closure.
 * The populateTcData activity snapshots all 20 CBSE TC fields.
 */
import { Logger } from '@nestjs/common';
import {
  AcademicStatus,
  DEFAULT_TC_CLEARANCE_DEPARTMENTS,
  GuardianRelationship,
  PromotionStatus,
  type ResultStatus,
  SocialCategory,
  TcStatus,
} from '@roviq/common-types';
import {
  academicYearsLive,
  type ClearanceRecord,
  type DrizzleDB,
  guardianProfilesLive,
  instituteConfigsLive,
  mkInstituteCtx,
  standardsLive,
  studentAcademicsLive,
  studentGuardianLinksLive,
  studentProfilesLive,
  type TcClearances,
  tcRegister,
  tcRegisterLive,
  tenantUserProfilesLive,
  withTenant,
} from '@roviq/database';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { dateToWords } from '../date-words.ts';
import { publishedResult } from '../exam-result.ts';
import {
  type ClassSubjects,
  classSubjects,
  subjectsTaken,
} from '../repositories/class-subjects.ts';
import {
  attendanceDays,
  lastPublishedExam,
  type PublishedExam,
} from '../repositories/student-academic-record.ts';
import type { CbseTcData, TCIssuanceActivities } from './tc-issuance.types.ts';

const logger = new Logger('TCIssuanceActivities');

// ── TC data helpers (extracted for readability) ───────────

/** PRD §5.2 field 7: compute "Whether failed, once/twice/N times" */
function computeFailureStatus(academics: Array<{ promotionStatus: string | null }>): string {
  const detained = academics.filter((a) => a.promotionStatus === PromotionStatus.DETAINED);
  if (detained.length === 0) return 'No';
  if (detained.length === 1) return 'Yes, once';
  if (detained.length === 2) return 'Yes, twice';
  return `Yes, ${detained.length} times`;
}

/** Resolve an i18nText jsonb value to a single display string (en → first → ''). */
function resolveI18n(value: Record<string, string> | null | undefined): string {
  if (!value) return '';
  return value.en ?? Object.values(value)[0] ?? '';
}

/** Extract father/guardian and mother names from guardian links */
function extractGuardianNames(
  links: Array<{
    relationship: string;
    firstName: Record<string, string>;
    lastName: Record<string, string> | null;
  }>,
): { fatherName: string | null; motherName: string | null } {
  const father = links.find(
    (g) =>
      g.relationship === GuardianRelationship.FATHER ||
      g.relationship === GuardianRelationship.LEGAL_GUARDIAN,
  );
  const mother = links.find((g) => g.relationship === GuardianRelationship.MOTHER);
  return {
    fatherName: father
      ? `${resolveI18n(father.firstName)} ${resolveI18n(father.lastName)}`.trim()
      : null,
    motherName: mother
      ? `${resolveI18n(mother.firstName)} ${resolveI18n(mother.lastName)}`.trim()
      : null,
  };
}

/** PRD §5.2 field 14: extract NCC/Scout/Guide from class_roles */
function extractNccScoutDetails(classRoles: unknown): string {
  const roles = Array.isArray(classRoles) ? (classRoles as string[]) : [];
  const items = roles.filter(
    (r) =>
      r.toLowerCase().includes('ncc') ||
      r.toLowerCase().includes('scout') ||
      r.toLowerCase().includes('guide'),
  );
  return items.length > 0 ? items.join(', ') : 'None';
}

/** Printed where the institute holds no data that decides the field. */
const NOT_IN_ROVIQ = 'As per institute records';

const RESULT_TEXT: { readonly [R in ResultStatus]?: string } = {
  PASS: 'Passed',
  FAIL: 'Failed',
  COMPARTMENT: 'Compartment',
};

/** Field 8: the class subjects by name, when every one of them is decided for the student. */
function subjectsText(
  academic: { standardId: string; sectionId: string; udiseClassCode: number | null } | null,
  all: ClassSubjects,
): string {
  if (!academic) return NOT_IN_ROVIQ;
  const { subjects, isComplete } = subjectsTaken(academic, all);
  if (!isComplete || subjects.length === 0) return NOT_IN_ROVIQ;
  return subjects
    .map((s) => s.name)
    .sort()
    .join(', ');
}

/** Field 10: the last published examination and its result, `Annual Exam (2025-26): Passed`. */
function examText(exam: PublishedExam | null): string {
  const status = exam && publishedResult(exam);
  const text = status && RESULT_TEXT[status];
  return exam && text ? `${resolveI18n(exam.name)} (${exam.yearLabel}): ${text}` : NOT_IN_ROVIQ;
}

/**
 * Field 12. The accounts desk clears by hand; the principal's override does not say the fees are
 * paid, and an institute that asks no accounts clearance has not recorded it.
 */
function feesPaidText(accounts: ClearanceRecord | undefined): string {
  if (!accounts || accounts.overridden) return NOT_IN_ROVIQ;
  return accounts.cleared ? 'Yes' : 'No';
}

/** Build the immutable 20-field CBSE TC data snapshot */
function buildCbseTcData(params: {
  userProfile:
    | {
        firstName: Record<string, string>;
        lastName: Record<string, string> | null;
        dateOfBirth: string | null;
        nationality: string | null;
      }
    | undefined;
  student: { socialCategory: SocialCategory; isRteAdmitted: boolean };
  fatherName: string | null;
  motherName: string | null;
  whetherFailed: string;
  latestAcademic: {
    promotionStatus: PromotionStatus | null;
    standardName: Record<string, string> | null;
  } | null;
  subjectsStudied: string;
  lastExamResult: string;
  attendance: { working: number; present: number };
  nccScoutGuide: string;
  allDuesPaid: string;
  reason: string;
}): CbseTcData {
  const {
    userProfile,
    student,
    fatherName,
    motherName,
    whetherFailed,
    latestAcademic,
    subjectsStudied,
    lastExamResult,
    attendance,
    nccScoutGuide,
    allDuesPaid,
    reason,
  } = params;
  const promotionStatus = latestAcademic?.promotionStatus ?? PromotionStatus.PENDING;
  const today = new Date().toISOString().split('T')[0];

  return {
    studentName:
      `${resolveI18n(userProfile?.firstName)} ${resolveI18n(userProfile?.lastName)}`.trim(),
    motherName,
    fatherOrGuardianName: fatherName,
    nationality: userProfile?.nationality ?? 'Indian',
    socialCategory: student.socialCategory ?? SocialCategory.GENERAL,
    dateOfBirthFigures: userProfile?.dateOfBirth ?? null,
    dateOfBirthWords: userProfile?.dateOfBirth ? dateToWords(userProfile.dateOfBirth) : null,
    whetherFailed,
    subjectsStudied,
    // The snapshot is a fixed English document, so the standard's `en` name is stored.
    classLastStudied: latestAcademic ? resolveI18n(latestAcademic.standardName) || null : null,
    lastExamResult,
    qualifiedForPromotion:
      promotionStatus === PromotionStatus.PROMOTED
        ? 'Yes'
        : promotionStatus === PromotionStatus.DETAINED
          ? 'No'
          : 'Pending',
    feesPaidUpTo: allDuesPaid,
    feeConcession: student.isRteAdmitted ? 'RTE Section 12(1)(c)' : 'None',
    nccScoutGuide,
    dateOfLeaving: today,
    reasonForLeaving: reason,
    totalWorkingDays: attendance.working > 0 ? String(attendance.working) : NOT_IN_ROVIQ,
    totalPresentDays: attendance.working > 0 ? String(attendance.present) : NOT_IN_ROVIQ,
    generalConduct: 'Good',
    remarks: '',
    dateOfIssue: null,
  };
}

// ── Activity factory ──────────────────────────────────────

export function createTCIssuanceActivities(db: DrizzleDB): TCIssuanceActivities {
  return {
    async validateRequest(tenantId, tcRegisterId, studentProfileId, skipClearance) {
      logger.log(`Validating TC request: ${tcRegisterId} for student ${studentProfileId}`);
      const ctx = mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities');

      return withTenant(db, ctx, async (tx) => {
        const [student] = await tx
          .select({ academicStatus: studentProfilesLive.academicStatus })
          .from(studentProfilesLive)
          .where(eq(studentProfilesLive.id, studentProfileId))
          .limit(1);
        if (!student) throw new Error('Student profile not found');
        if (student.academicStatus !== AcademicStatus.ENROLLED) {
          throw new Error(`Student is not enrolled (status: ${student.academicStatus})`);
        }

        const [config] = await tx
          .select({ departments: instituteConfigsLive.tcClearanceDepartments })
          .from(instituteConfigsLive)
          .where(eq(instituteConfigsLive.tenantId, tenantId))
          .limit(1);
        // An institute without a configuration row has the column's default.
        const departments = skipClearance
          ? []
          : (config?.departments ?? DEFAULT_TC_CLEARANCE_DEPARTMENTS);
        const clearances: TcClearances = Object.fromEntries(
          departments.map((department) => [department, { cleared: false }]),
        );
        const outcome =
          departments.length > 0 ? TcStatus.CLEARANCE_PENDING : TcStatus.CLEARANCE_COMPLETE;

        // Only from REQUESTED: a retry must not wipe a decision recorded meanwhile, and a TC
        // cancelled meanwhile must stay cancelled.
        const moved = await tx
          .update(tcRegister)
          .set({ status: outcome, clearances })
          .where(and(eq(tcRegister.id, tcRegisterId), eq(tcRegister.status, TcStatus.REQUESTED)))
          .returning({ id: tcRegister.id });
        if (moved.length > 0) {
          logger.log(`TC ${tcRegisterId}: status → ${outcome}`);
          return outcome;
        }

        const [current] = await tx
          .select({ status: tcRegisterLive.status })
          .from(tcRegisterLive)
          .where(eq(tcRegisterLive.id, tcRegisterId))
          .limit(1);
        if (
          current?.status === TcStatus.CLEARANCE_PENDING ||
          current?.status === TcStatus.CLEARANCE_COMPLETE
        ) {
          return current.status;
        }
        logger.warn(`TC ${tcRegisterId} is no longer awaiting validation; stopping`);
        return 'STOPPED';
      });
    },

    async populateTcData(tenantId, tcRegisterId, studentProfileId) {
      logger.log(`Populating TC data for TC ${tcRegisterId}`);

      // Fetch student_profile
      const sp = await withTenant(
        db,
        mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities'),
        async (tx) => {
          return tx
            .select({
              userId: studentProfilesLive.userId,
              membershipId: studentProfilesLive.membershipId,
              socialCategory: studentProfilesLive.socialCategory,
              isRteAdmitted: studentProfilesLive.isRteAdmitted,
            })
            .from(studentProfilesLive)
            .where(eq(studentProfilesLive.id, studentProfileId))
            .limit(1);
        },
      );
      if (sp.length === 0) throw new Error('Student profile not found');
      const student = sp[0];

      // The institute's own record of the student
      const up = await withTenant(
        db,
        mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities'),
        async (tx) => {
          return tx
            .select({
              firstName: tenantUserProfilesLive.firstName,
              lastName: tenantUserProfilesLive.lastName,
              dateOfBirth: tenantUserProfilesLive.dateOfBirth,
              nationality: tenantUserProfilesLive.nationality,
            })
            .from(tenantUserProfilesLive)
            .where(
              and(
                eq(tenantUserProfilesLive.tenantId, tenantId),
                eq(tenantUserProfilesLive.userId, student.userId),
              ),
            )
            .limit(1);
        },
      );

      // Fetch guardian names via JOIN
      const guardianLinks = await withTenant(
        db,
        mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities'),
        async (tx) => {
          return tx
            .select({
              relationship: studentGuardianLinksLive.relationship,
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
            )
            .where(eq(studentGuardianLinksLive.studentProfileId, studentProfileId));
        },
      );

      // Oldest year first, so the last row is the class the student last studied
      const academics = await withTenant(
        db,
        mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities'),
        async (tx) => {
          return tx
            .select({
              promotionStatus: studentAcademicsLive.promotionStatus,
              classRoles: studentAcademicsLive.classRoles,
              academicYearId: studentAcademicsLive.academicYearId,
              standardId: studentAcademicsLive.standardId,
              sectionId: studentAcademicsLive.sectionId,
              standardName: standardsLive.name,
              udiseClassCode: standardsLive.udiseClassCode,
            })
            .from(studentAcademicsLive)
            .innerJoin(
              academicYearsLive,
              eq(academicYearsLive.id, studentAcademicsLive.academicYearId),
            )
            .leftJoin(standardsLive, eq(standardsLive.id, studentAcademicsLive.standardId))
            .where(eq(studentAcademicsLive.studentProfileId, studentProfileId))
            .orderBy(asc(academicYearsLive.startDate));
        },
      );

      const latestAcademic = academics.at(-1) ?? null;
      const record = await withTenant(
        db,
        mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities'),
        async (tx) => ({
          subjects: await classSubjects(tx, latestAcademic ? [latestAcademic.standardId] : []),
          exam: await lastPublishedExam(tx, student.membershipId),
          attendance: latestAcademic
            ? await attendanceDays(tx, {
                membershipId: student.membershipId,
                academicYearId: latestAcademic.academicYearId,
              })
            : { working: 0, present: 0 },
        }),
      );

      // Fetch TC reason + clearances
      const tcRow = await withTenant(
        db,
        mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities'),
        async (tx) => {
          return tx
            .select({ reason: tcRegisterLive.reason, clearances: tcRegisterLive.clearances })
            .from(tcRegisterLive)
            .where(eq(tcRegisterLive.id, tcRegisterId))
            .limit(1);
        },
      );

      // Build snapshot using extracted helpers
      const { fatherName, motherName } = extractGuardianNames(guardianLinks);
      const accounts = tcRow[0]?.clearances?.ACCOUNTS;

      const tcData = buildCbseTcData({
        userProfile: up[0],
        student,
        fatherName,
        motherName,
        whetherFailed: computeFailureStatus(academics),
        latestAcademic,
        subjectsStudied: subjectsText(latestAcademic, record.subjects),
        lastExamResult: examText(record.exam),
        attendance: record.attendance,
        nccScoutGuide: extractNccScoutDetails(latestAcademic?.classRoles),
        allDuesPaid: feesPaidText(accounts),
        reason: tcRow[0]?.reason ?? 'Transfer',
      });

      // Persist snapshot, only while the TC is still on its way to GENERATED
      const generated = await withTenant(
        db,
        mkInstituteCtx(tenantId, 'workflow:tc-issuance.activities'),
        async (tx) => {
          return tx
            .update(tcRegister)
            .set({
              tcData,
              status: TcStatus.GENERATED,
              generatedAt: new Date(),
            })
            .where(
              and(
                eq(tcRegister.id, tcRegisterId),
                // Only once every department cleared it. GENERATED: a retry.
                inArray(tcRegister.status, [TcStatus.CLEARANCE_COMPLETE, TcStatus.GENERATED]),
              ),
            )
            .returning({ id: tcRegister.id });
        },
      );
      if (generated.length === 0) {
        logger.warn(`TC ${tcRegisterId} is no longer awaiting its data; nothing written`);
        return null;
      }

      logger.log(`TC ${tcRegisterId}: 20 CBSE fields populated → status=generated`);
      return { tcData };
    },
  };
}
