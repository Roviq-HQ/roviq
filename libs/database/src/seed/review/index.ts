// The demo institute and teacher account behind `pnpm review:create` (#672): what an app store
// reviewer signs in to. Everything is one transaction on the built-in reseller; the institute's
// own rows are written as the institute (roviq_app, RLS in force), the accounts as the platform.
// The services that make these rows need a request, an event bus and a mailer, so the rows are
// made here the way the demo seed makes them, each honouring the rule its service checks.

import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import {
  DEFAULT_SECTION_STRENGTH_NORMS,
  DefaultRoles,
  EXAM_STATE_MACHINE,
  INSTITUTE_STATE_MACHINE,
  TIMETABLE_STATE_MACHINE,
} from '@roviq/common-types';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { ROVIQ_DIRECT_RESELLER_ID, SYSTEM_USER_ID } from '../../constants.ts';
import { createDefaultCertificateTemplates } from '../../institute-default-certificate-templates.ts';
import { refreshInstituteDefaultRoles } from '../../institute-default-roles.ts';
import type { DrizzleDB } from '../../providers.ts';
import {
  attendanceEntries,
  attendanceSessions,
  examMarks,
  examSchedules,
  exams,
  examsLive,
  examTermsLive,
  gradingSchemesLive,
  instituteConfigs,
  instituteNotificationConfigs,
  institutes,
  institutesLive,
  memberships,
  membershipsLive,
  refreshTokens,
  rolesLive,
  sectionsLive,
  staffProfiles,
  standardsLive,
  studentAcademics,
  studentAcademicsLive,
  studentProfiles,
  studentProfilesLive,
  subjectsLive,
  timetableEntries,
  timetablePeriods,
  timetableSections,
  timetables,
  timetablesLive,
  userProfiles,
  users,
  usersLive,
} from '../../schema/index.ts';
import type { AdmissionNumberConfig } from '../../schema/tenant/institute-configs.ts';
import {
  admissionSeriesName,
  formatSequenceValue,
  resolveAdmissionPrefix,
  resolveAdmissionYear,
} from '../../sequences/admission-number.ts';
import { mkAdminCtx, mkInstituteCtx, withAdmin, withTenant } from '../../tenant-db.ts';
import { seedAdmissionSequences } from '../admission-sequences.ts';
import { linkSubjectsToStructure, seedAcademicStructure, seedSubjects } from '../demo/academics.ts';
import { seedExaminations } from '../demo/examinations.ts';
import type { SeedAdmission } from '../fixtures.ts';
import { seedTenantUserProfile } from '../tenant-user-profile.ts';
import {
  MARKED_ATTENDANCE_DAYS,
  REVIEW_ADMISSION_NUMBER_CONFIG,
  REVIEW_CLASS_TESTS,
  REVIEW_EMAIL_DOMAIN,
  REVIEW_INSTITUTE,
  REVIEW_PERIODS,
  REVIEW_STANDARDS,
  REVIEW_SUBJECT_MAPPINGS,
  REVIEW_SUBJECTS,
  REVIEW_TEACHER_NAME,
  REVIEW_TEACHER_SUBJECTS,
  REVIEW_WORKING_DAYS,
  reviewClassTestMark,
  reviewStudentName,
  STUDENTS_PER_SECTION,
} from './data.ts';

export { REVIEW_INSTITUTE } from './data.ts';

const ORIGIN = 'seeder:review-account';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const WEEKDAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
] as const;

/** A refusal the operator can act on; its message holds no secret. */
export class ReviewAccountError extends Error {}

export type SeedReviewResult = { kind: 'created'; instituteId: string } | { kind: 'exists' };

/** Which institute is the demo one: `REVIEW_INSTITUTE` in production, a fresh one per spec run. */
export interface ReviewInstituteKey {
  slug: string;
  code: string;
}

/**
 * Creates the demo institute with its teacher, or does nothing when the institute exists.
 * The password is hashed here and goes nowhere else. `today` (YYYY-MM-DD, the institute's own
 * date) places the academic year, the marked days and the exam.
 */
export async function seedReviewInstitute(
  db: DrizzleDB,
  key: ReviewInstituteKey,
  teacher: { username: string; password: string },
  today: string,
): Promise<SeedReviewResult> {
  const teacherHash = await hash(teacher.password);
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    INSTITUTE_STATE_MACHINE.assertTransition('PENDING', 'ACTIVE');
    const [institute] = await tx
      .insert(institutes)
      .values({
        name: REVIEW_INSTITUTE.name,
        slug: key.slug,
        code: key.code,
        type: 'SCHOOL',
        structureFramework: 'NEP',
        // Setup below is complete before the transaction commits; nobody sees it half made.
        status: 'ACTIVE',
        setupStatus: 'COMPLETED',
        isDemo: true,
        // The built-in reseller: the demo institute belongs to no customer.
        resellerId: ROVIQ_DIRECT_RESELLER_ID,
        departments: ['UPPER_PRIMARY'],
        supportedLocales: ['en', 'hi'],
        defaultLocale: 'en',
        ...BY,
      })
      .onConflictDoNothing()
      .returning({ id: institutes.id });
    if (!institute) {
      // Only the slug makes it the demo institute; another institute may just hold the code.
      const [demo] = await tx
        .select({ id: institutes.id })
        .from(institutes) // allow-base-read: a deleted institute still holds the slug
        .where(eq(institutes.slug, key.slug))
        .limit(1);
      if (demo) return { kind: 'exists' };
      throw new ReviewAccountError(
        `Another institute holds the code "${key.code}"; the demo institute was not created`,
      );
    }
    const tenantId = institute.id;

    const email = `${teacher.username}@${REVIEW_EMAIL_DOMAIN}`;
    const [taken] = await tx
      .select({ id: usersLive.id })
      .from(usersLive)
      .where(sql`${usersLive.username} = ${teacher.username} OR ${usersLive.email} = ${email}`)
      .limit(1);
    if (taken) throw new ReviewAccountError(`The username "${teacher.username}" is already taken`);

    await setUpInstitute(tx, tenantId, {
      admissionNumberConfig: REVIEW_ADMISSION_NUMBER_CONFIG,
      whatsappEnabled: false,
    });
    const year = await seedReviewAcademics(tx, tenantId, today, 'Demo Institute (NEP)');
    const teacherUserId = await insertAccount(tx, tenantId, {
      username: teacher.username,
      email,
      passwordHash: teacherHash,
      mustChangePassword: false,
      name: REVIEW_TEACHER_NAME,
    });
    const sections = await readSections(tx, tenantId, year.id);
    const students = await insertStudentAccounts(tx, tenantId, sections);

    const admissions = await withTenant(tx, mkInstituteCtx(tenantId, ORIGIN), async (itx) => {
      const teacherMembershipId = await insertTeacher(itx, tenantId, teacherUserId, year);
      const enrolled = await enrolStudents(itx, tenantId, year, students);
      const days = markedDays(today, year.startDate);
      const subjectIds = await reviewSubjectIds(itx);
      await insertTimetable(itx, tenantId, year, sections, teacherMembershipId, subjectIds);
      await insertAttendance(itx, tenantId, year.id, days, teacherMembershipId, enrolled);
      const openExamDate = days[days.length - 1] ?? today;
      // Before the unit test, so they are also made first.
      await insertClassTests(itx, tenantId, year, openExamDate, {
        subjectIds: REVIEW_TEACHER_SUBJECTS.map((code) => subjectIds[code]),
        sections,
        students: enrolled.map((s) => ({ ...s, sectionId: s.section.id })),
        tests: REVIEW_CLASS_TESTS,
      });
      await insertOpenExam(itx, tenantId, year.id, openExamDate, {
        subjectId: subjectIds[REVIEW_TEACHER_SUBJECTS[0]],
        sections,
        enrolled,
      });
      return enrolled.map((s) => s.admission);
    });
    // Its own wrapper: the role set inside withTenant lasts to the end of the outer transaction.
    await withAdmin(tx, mkAdminCtx(ORIGIN), (atx) =>
      seedAdmissionSequences(atx, tenantId, REVIEW_ADMISSION_NUMBER_CONFIG, admissions),
    );
    return { kind: 'created', instituteId: tenantId };
  });
}

/** Whether the demo institute exists, deleted or not: its slug stays taken either way. */
export async function reviewInstituteExists(
  db: DrizzleDB,
  key: ReviewInstituteKey,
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
 * Gives the demo teacher a new password and ends every session the old one opened, as a
 * password change does. False when the demo institute has no teacher of that username.
 */
export async function rotateReviewTeacherPassword(
  db: DrizzleDB,
  key: ReviewInstituteKey,
  teacher: { username: string; password: string },
): Promise<boolean> {
  const passwordHash = await hash(teacher.password);
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const [row] = await tx
      .select({ userId: usersLive.id })
      .from(usersLive)
      .innerJoin(membershipsLive, eq(membershipsLive.userId, usersLive.id))
      .innerJoin(institutesLive, eq(institutesLive.id, membershipsLive.tenantId))
      .innerJoin(rolesLive, eq(rolesLive.id, membershipsLive.roleId))
      .where(
        and(
          eq(usersLive.username, teacher.username),
          eq(institutesLive.slug, key.slug),
          // Only the teacher: a student account of the demo institute never gets a password.
          sql`${rolesLive.name}->>'en' = ${DefaultRoles.ClassTeacher}`,
        ),
      )
      .limit(1);
    if (!row) return false;
    await tx
      .update(users)
      .set({
        passwordHash,
        mustChangePassword: false,
        passwordChangedAt: new Date(),
        tokenVersion: sql`${users.tokenVersion} + 1`,
        updatedBy: SYSTEM_USER_ID,
      })
      .where(eq(users.id, row.userId));
    await tx
      .update(refreshTokens)
      .set({ revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGE' })
      .where(and(eq(refreshTokens.userId, row.userId), isNull(refreshTokens.revokedAt)));
    return true;
  });
}

/**
 * The steps of institute setup (`InstituteSetupService.runSetup`), with no first admin. Shared
 * with `pnpm sandbox:create`.
 */
export async function setUpInstitute(
  tx: DrizzleDB,
  tenantId: string,
  options: { admissionNumberConfig: AdmissionNumberConfig; whatsappEnabled: boolean },
): Promise<void> {
  await refreshInstituteDefaultRoles(tx, tenantId, SYSTEM_USER_ID);
  for (const notificationType of ['FEE', 'ATTENDANCE', 'APPROVAL']) {
    await tx.insert(instituteNotificationConfigs).values({
      tenantId,
      notificationType,
      inAppEnabled: true,
      whatsappEnabled: options.whatsappEnabled,
      emailEnabled: true,
      pushEnabled: false,
      digestEnabled: false,
      ...BY,
    });
  }
  await tx.insert(instituteConfigs).values({
    tenantId,
    sectionStrengthNorms: { ...DEFAULT_SECTION_STRENGTH_NORMS },
    admissionNumberConfig: options.admissionNumberConfig,
    ...BY,
  });
  await createDefaultCertificateTemplates(tx, tenantId, SYSTEM_USER_ID);
}

export interface ReviewYear {
  id: string;
  startDate: string;
  endDate: string;
}

/** Two standards of two sections, five subjects and the exam set-up, in the year of `today`. */
export async function seedReviewAcademics(
  tx: DrizzleDB,
  tenantId: string,
  today: string,
  structureName: string,
): Promise<ReviewYear> {
  // From the parts: the helper reads the local month, and `new Date('YYYY-MM-DD')` is UTC.
  const [y, m, d] = today.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  const [{ id: newYearId }] = (await tx.execute<{ id: string }>(sql`SELECT uuidv7()::text AS id`))
    .rows;
  const year = await seedAcademicStructure(
    tx,
    tenantId,
    newYearId,
    REVIEW_STANDARDS,
    structureName,
    day,
  );
  if (!year) throw new Error('The institute has no academic year');
  const subjectIds = await seedSubjects(tx, tenantId, REVIEW_SUBJECTS);
  await linkSubjectsToStructure(tx, tenantId, year.id, subjectIds, REVIEW_SUBJECT_MAPPINGS);
  // Grading schemes, terms, co-scholastic areas and a report card template; no exam.
  await seedExaminations(tx, tenantId, year.id, false);
  // The same April-to-March year seedAcademicStructure opened.
  const startYear = day.getMonth() >= 3 ? day.getFullYear() : day.getFullYear() - 1;
  return {
    id: year.id,
    startDate: `${startYear}-04-01`,
    endDate: `${startYear + 1}-03-31`,
  };
}

export interface ReviewSection {
  id: string;
  label: string;
  standardId: string;
  standardName: string;
}

export async function readSections(
  tx: DrizzleDB,
  tenantId: string,
  academicYearId: string,
): Promise<ReviewSection[]> {
  const rows = await tx
    .select({
      id: sectionsLive.id,
      label: sectionsLive.displayLabel,
      standardId: sectionsLive.standardId,
      standardName: standardsLive.name,
    })
    .from(sectionsLive)
    .innerJoin(standardsLive, eq(standardsLive.id, sectionsLive.standardId))
    .where(
      and(eq(sectionsLive.tenantId, tenantId), eq(sectionsLive.academicYearId, academicYearId)),
    )
    .orderBy(asc(standardsLive.numericOrder), asc(sectionsLive.displayLabel));
  return rows.map((row) => ({
    id: row.id,
    label: (row.label ?? '').replace('Class ', ''),
    standardId: row.standardId,
    standardName: row.standardName.en ?? '',
  }));
}

/** A platform account made by the institute (as staff and student creation make one). */
export async function insertAccount(
  tx: DrizzleDB,
  tenantId: string,
  account: {
    username: string;
    email: string;
    passwordHash: string;
    mustChangePassword: boolean;
    name: { firstName: Record<string, string>; lastName: Record<string, string> };
  },
): Promise<string> {
  const [user] = await tx
    .insert(users)
    .values({
      username: account.username,
      email: account.email,
      passwordHash: account.passwordHash,
      mustChangePassword: account.mustChangePassword,
      passwordChangedAt: account.mustChangePassword ? null : new Date(),
      originTenantId: tenantId,
      ...BY,
    })
    .returning({ id: users.id });
  await tx.insert(userProfiles).values({ userId: user.id, ...account.name, ...BY });
  return user.id;
}

interface StudentAccount {
  userId: string;
  section: ReviewSection;
  seat: number;
}

/**
 * Students cannot sign in: each account holds the hash of a random password that is thrown
 * away, and must be changed, as an admitted student's account does until the institute sends
 * the sign-in details.
 */
async function insertStudentAccounts(
  tx: DrizzleDB,
  tenantId: string,
  sections: ReviewSection[],
): Promise<StudentAccount[]> {
  const accounts: StudentAccount[] = [];
  for (const section of sections) {
    for (let seat = 1; seat <= STUDENTS_PER_SECTION; seat++) {
      const handle = `demo-${tenantId.slice(-8)}-${section.label.toLowerCase()}-${seat}`;
      const userId = await insertAccount(tx, tenantId, {
        username: handle,
        email: `${handle}@${REVIEW_EMAIL_DOMAIN}`,
        passwordHash: await hash(randomBytes(24).toString('base64url')),
        mustChangePassword: true,
        name: reviewStudentName(section.label, seat),
      });
      accounts.push({ userId, section, seat });
    }
  }
  return accounts;
}

export async function roleId(tx: DrizzleDB, tenantId: string, name: string): Promise<string> {
  const [role] = await tx
    .select({ id: rolesLive.id })
    .from(rolesLive)
    .where(and(eq(rolesLive.tenantId, tenantId), sql`${rolesLive.name}->>'en' = ${name}`))
    .limit(1);
  if (!role) throw new Error(`The institute has no ${name} role`);
  return role.id;
}

/** The teacher's membership, the institute's copy of the name and the staff record. */
async function insertTeacher(
  tx: DrizzleDB,
  tenantId: string,
  userId: string,
  year: ReviewYear,
): Promise<string> {
  const [membership] = await tx
    .insert(memberships)
    .values({
      userId,
      tenantId,
      roleId: await roleId(tx, tenantId, DefaultRoles.ClassTeacher),
      ...BY,
    })
    .returning({ id: memberships.id });
  await seedTenantUserProfile(tx, { tenantId, userId, ...REVIEW_TEACHER_NAME });
  await tx.insert(staffProfiles).values({
    userId,
    membershipId: membership.id,
    tenantId,
    employeeId: 'DEMO/STAFF/001',
    designation: 'TGT Mathematics',
    employmentType: 'REGULAR',
    // Not in the future (the staff service's rule).
    dateOfJoining: year.startDate,
    isClassTeacher: false,
    ...BY,
  });
  return membership.id;
}

interface EnrolledStudent {
  membershipId: string;
  section: ReviewSection;
  seat: number;
  admission: SeedAdmission;
}

/** Membership, profile copy, student profile and enrolment, as `admitStudent` writes them. */
async function enrolStudents(
  tx: DrizzleDB,
  tenantId: string,
  year: ReviewYear,
  students: StudentAccount[],
): Promise<EnrolledStudent[]> {
  const studentRoleId = await roleId(tx, tenantId, DefaultRoles.Student);
  const enrolled: EnrolledStudent[] = [];
  for (const [index, student] of students.entries()) {
    const { section, seat } = student;
    const [membership] = await tx
      .insert(memberships)
      .values({ userId: student.userId, tenantId, roleId: studentRoleId, ...BY })
      .returning({ id: memberships.id });
    await seedTenantUserProfile(tx, {
      tenantId,
      userId: student.userId,
      ...reviewStudentName(section.label, seat),
      gender: seat % 2 === 0 ? 'FEMALE' : 'MALE',
    });
    const admission = admissionOf(
      section,
      index + 1,
      year.startDate,
      REVIEW_ADMISSION_NUMBER_CONFIG,
    );
    const [profile] = await tx
      .insert(studentProfiles)
      .values({
        userId: student.userId,
        membershipId: membership.id,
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
    enrolled.push({ membershipId: membership.id, section, seat, admission });
  }
  return enrolled;
}

/** The admission number the runtime would issue in this section's series. */
export function admissionOf(
  section: ReviewSection,
  value: number,
  date: string,
  config: AdmissionNumberConfig,
): SeedAdmission {
  const numericOrder = Number(section.standardName.replace(/\D/g, ''));
  const prefix = resolveAdmissionPrefix(config, numericOrder);
  const [y, m, d] = date.split('-').map(Number);
  const yearPart = resolveAdmissionYear(config, new Date(y, m - 1, d));
  return {
    numericOrder,
    value,
    admissionDate: date,
    prefix,
    series: admissionSeriesName(prefix),
    admissionNumber: formatSequenceValue(config.format, {
      prefix,
      year: yearPart,
      value: BigInt(value),
    }),
  };
}

export async function reviewSubjectIds(tx: DrizzleDB): Promise<Record<string, string>> {
  const rows = await tx
    .select({ id: subjectsLive.id, shortName: subjectsLive.shortName })
    .from(subjectsLive);
  const ids: Record<string, string> = {};
  for (const row of rows) if (row.shortName) ids[row.shortName] = row.id;
  for (const code of REVIEW_TEACHER_SUBJECTS) {
    if (!ids[code]) throw new Error(`The institute has no subject ${code}`);
  }
  return ids;
}

/**
 * An ACTIVE weekly timetable over the four sections for the whole year. The teacher takes one
 * section in every teaching period of every working day, so they are never in two places at
 * once (the schedule service's teacher-conflict rule), and each section gets both subjects.
 */
export async function insertTimetable(
  tx: DrizzleDB,
  tenantId: string,
  year: ReviewYear,
  sections: ReviewSection[],
  teacherMembershipId: string,
  subjectIds: Record<string, string>,
): Promise<void> {
  TIMETABLE_STATE_MACHINE.assertTransition('DRAFT', 'ACTIVE');
  const [timetable] = await tx
    .insert(timetables)
    .values({
      tenantId,
      academicYearId: year.id,
      name: { en: 'Weekly Timetable', hi: 'साप्ताहिक टाइमटेबल' },
      status: 'ACTIVE',
      effectiveFrom: year.startDate,
      effectiveTo: year.endDate,
      workingDays: [...REVIEW_WORKING_DAYS],
      dayStartTime: REVIEW_PERIODS[0].startTime,
      defaultPeriodDurationMins: 45,
      ...BY,
    })
    .returning({ id: timetables.id });

  await tx
    .insert(timetableSections)
    .values(sections.map((s) => ({ tenantId, timetableId: timetable.id, sectionId: s.id, ...BY })));

  const periods = await tx
    .insert(timetablePeriods)
    .values(
      REVIEW_PERIODS.map((p, index) => ({
        tenantId,
        timetableId: timetable.id,
        kind: p.kind,
        label: p.label,
        sequence: index + 1,
        startTime: p.startTime,
        endTime: p.endTime,
        session: 'MAIN' as const,
        ...BY,
      })),
    )
    .returning({ id: timetablePeriods.id, kind: timetablePeriods.kind });
  // A break holds no subject or teacher (the schedule service's rule).
  const teaching = periods.filter((p) => p.kind === 'PERIOD');

  const entries = REVIEW_WORKING_DAYS.flatMap((dayOfWeek, day) =>
    teaching.map((period, index) => {
      const section = sections[(index + day) % sections.length];
      const subject = REVIEW_TEACHER_SUBJECTS[index % REVIEW_TEACHER_SUBJECTS.length];
      return {
        tenantId,
        timetableId: timetable.id,
        periodId: period.id,
        sectionId: section.id,
        dayOfWeek,
        splitIndex: 0,
        subjectId: subjectIds[subject],
        teacherId: teacherMembershipId,
        // One room per section: a room is never booked twice in a slot.
        room: `Room ${section.label}`,
        ...BY,
      };
    }),
  );
  await tx.insert(timetableEntries).values(entries);
}

function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The last few working days before today, oldest first. Each is a past day of the year on a
 * weekday the timetable runs, and the institute has no holiday (the attendance service's rules).
 */
function markedDays(today: string, yearStart: string): string[] {
  const days: string[] = [];
  for (let back = 1; days.length < MARKED_ATTENDANCE_DAYS && back <= 14; back++) {
    const date = shiftDays(today, -back);
    if (date < yearStart) break;
    const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
    if ((REVIEW_WORKING_DAYS as readonly string[]).includes(weekday)) days.push(date);
  }
  return days.reverse();
}

/** A daily register per section and day, every enrolled student marked, one absent. */
async function insertAttendance(
  tx: DrizzleDB,
  tenantId: string,
  academicYearId: string,
  days: string[],
  lecturerId: string,
  enrolled: EnrolledStudent[],
): Promise<void> {
  const bySection = new Map<string, EnrolledStudent[]>();
  for (const student of enrolled) {
    bySection.set(student.section.id, [...(bySection.get(student.section.id) ?? []), student]);
  }
  for (const [dayIndex, date] of days.entries()) {
    for (const [sectionId, students] of bySection) {
      const [session] = await tx
        .insert(attendanceSessions)
        .values({
          tenantId,
          sectionId,
          academicYearId,
          date,
          period: null,
          subjectId: null,
          lecturerId,
          overrideCheck: false,
          ...BY,
        })
        .returning({ id: attendanceSessions.id });
      await tx.insert(attendanceEntries).values(
        students.map((student, index) => ({
          tenantId,
          sessionId: session.id,
          studentId: student.membershipId,
          status:
            index === (dayIndex * 3) % students.length ? ('ABSENT' as const) : ('PRESENT' as const),
          mode: 'MANUAL' as const,
          ...BY,
        })),
      );
    }
  }
}

/** The grading scheme and first term every demo exam is in. */
async function examSetup(
  tx: DrizzleDB,
  academicYearId: string,
): Promise<{ scheme: string; term: string }> {
  const [scheme] = await tx
    .select({ id: gradingSchemesLive.id })
    .from(gradingSchemesLive)
    .where(eq(gradingSchemesLive.kind, 'SCHOLASTIC'))
    .orderBy(asc(gradingSchemesLive.id))
    .limit(1);
  const [term] = await tx
    .select({ id: examTermsLive.id })
    .from(examTermsLive)
    .where(and(eq(examTermsLive.academicYearId, academicYearId), eq(examTermsLive.sequence, 1)))
    .limit(1);
  if (!scheme || !term) throw new Error('The demo institute has no grading scheme or term');
  return { scheme: scheme.id, term: term.id };
}

interface ClassTestStudent {
  membershipId: string;
  sectionId: string;
  seat: number;
}

/**
 * Each of `tests` LOCKED, a paper in each subject per section, every student marked. Held the
 * given weeks before the open exam, never before the year starts. Returns the names added.
 */
async function insertClassTests(
  tx: DrizzleDB,
  tenantId: string,
  year: { id: string; startDate: string },
  openExamDate: string,
  paper: {
    subjectIds: string[];
    sections: ReviewSection[];
    students: ClassTestStudent[];
    tests: readonly (typeof REVIEW_CLASS_TESTS)[number][];
  },
): Promise<string[]> {
  const { scheme, term } = await examSetup(tx, year.id);
  EXAM_STATE_MACHINE.assertTransition('DRAFT', 'SCHEDULED');
  EXAM_STATE_MACHINE.assertTransition('SCHEDULED', 'MARKS_ENTRY');
  EXAM_STATE_MACHINE.assertTransition('MARKS_ENTRY', 'LOCKED');
  const added: string[] = [];
  for (const test of paper.tests) {
    const testIndex = REVIEW_CLASS_TESTS.findIndex((t) => t.name.en === test.name.en);
    const held = shiftDays(openExamDate, -7 * test.weeksBefore);
    // ISO dates: the text order is the date order.
    const examDate = held.localeCompare(year.startDate) < 0 ? year.startDate : held;
    const [exam] = await tx
      .insert(exams)
      .values({
        tenantId,
        academicYearId: year.id,
        examTermId: term,
        name: test.name,
        type: 'PERIODIC_TEST',
        status: 'LOCKED',
        gradingSchemeId: scheme,
        startDate: examDate,
        endDate: examDate,
        weightInTerm: 10,
        ...BY,
      })
      .returning({ id: exams.id });

    // One subject an hour, each section in its own room: no section or room clash.
    const schedules = await tx
      .insert(examSchedules)
      .values(
        paper.sections.flatMap((section) =>
          paper.subjectIds.map((subjectId, hour) => ({
            tenantId,
            examId: exam.id,
            sectionId: section.id,
            subjectId,
            component: 'THEORY' as const,
            examDate,
            startTime: `${String(9 + hour).padStart(2, '0')}:00`,
            endTime: `${String(9 + hour).padStart(2, '0')}:45`,
            maxMarks: 25,
            passMarks: 8,
            room: `Room ${section.label}`,
            ...BY,
          })),
        ),
      )
      .returning({
        id: examSchedules.id,
        sectionId: examSchedules.sectionId,
        subjectId: examSchedules.subjectId,
      });

    await tx.insert(examMarks).values(
      schedules.flatMap((schedule) => {
        const subject = paper.subjectIds.indexOf(schedule.subjectId);
        return paper.students
          .filter((s) => s.sectionId === schedule.sectionId)
          .map((student) => ({
            tenantId,
            examScheduleId: schedule.id,
            studentId: student.membershipId,
            obtainedMarks: reviewClassTestMark(testIndex, student.seat, subject),
            isAbsent: false,
            isExempted: false,
            ...BY,
          }));
      }),
    );
    added.push(test.name.en);
  }
  return added;
}

/**
 * Adds to the existing demo institute the demo data a newer seed has and it lacks: today the
 * class tests, each by its name. Touches no account, password, attendance or open exam; a
 * second run adds nothing. Returns the names added.
 */
export async function refreshReviewData(
  db: DrizzleDB,
  key: ReviewInstituteKey,
  today: string,
): Promise<string[]> {
  return withAdmin(db, mkAdminCtx(ORIGIN), async (tx) => {
    const [demo] = await tx
      .select({ id: institutesLive.id })
      .from(institutesLive)
      .where(eq(institutesLive.slug, key.slug))
      .limit(1);
    if (!demo) {
      throw new ReviewAccountError(
        'There is no demo institute; run review:create without --refresh-data to create it.',
      );
    }
    return withTenant(tx, mkInstituteCtx(demo.id, ORIGIN), async (itx) => {
      // The demo timetable spans the whole year it was made in.
      const [timetable] = await itx
        .select({ yearId: timetablesLive.academicYearId, from: timetablesLive.effectiveFrom })
        .from(timetablesLive)
        .where(eq(timetablesLive.status, 'ACTIVE'))
        .limit(1);
      if (!timetable) throw new Error('The demo institute has no active timetable');
      const year = { id: timetable.yearId, startDate: timetable.from };

      const existing = await itx
        .select({ name: examsLive.name, status: examsLive.status, start: examsLive.startDate })
        .from(examsLive)
        .where(eq(examsLive.academicYearId, year.id));
      const names = new Set(existing.map((e) => e.name.en));
      const tests = REVIEW_CLASS_TESTS.filter((t) => !names.has(t.name.en));
      if (tests.length === 0) return [];

      const openDates = existing
        .flatMap((e) => (e.status === 'MARKS_ENTRY' && e.start !== null ? [e.start] : []))
        .sort();
      const students = await itx
        .select({
          membershipId: studentProfilesLive.membershipId,
          sectionId: studentAcademicsLive.sectionId,
          rollNumber: studentAcademicsLive.rollNumber,
        })
        .from(studentAcademicsLive)
        .innerJoin(
          studentProfilesLive,
          eq(studentProfilesLive.id, studentAcademicsLive.studentProfileId),
        )
        .where(eq(studentAcademicsLive.academicYearId, year.id));
      const subjectIds = await reviewSubjectIds(itx);
      return insertClassTests(itx, demo.id, year, openDates[0] ?? today, {
        subjectIds: REVIEW_TEACHER_SUBJECTS.map((code) => subjectIds[code]),
        sections: await readSections(itx, demo.id, year.id),
        students: students.map((s) => ({
          membershipId: s.membershipId,
          sectionId: s.sectionId,
          seat: Number(s.rollNumber),
        })),
        tests,
      });
    });
  });
}

/**
 * A unit test in MARKS_ENTRY with one paper per section in the teacher's first subject. Half of
 * the first section's marks are in, so the reviewer sees both entered and open rows.
 */
async function insertOpenExam(
  tx: DrizzleDB,
  tenantId: string,
  academicYearId: string,
  examDate: string,
  paper: { subjectId: string; sections: ReviewSection[]; enrolled: EnrolledStudent[] },
): Promise<void> {
  const { scheme, term } = await examSetup(tx, academicYearId);

  EXAM_STATE_MACHINE.assertTransition('DRAFT', 'SCHEDULED');
  EXAM_STATE_MACHINE.assertTransition('SCHEDULED', 'MARKS_ENTRY');
  const [exam] = await tx
    .insert(exams)
    .values({
      tenantId,
      academicYearId,
      examTermId: term,
      name: { en: 'Unit Test 1', hi: 'यूनिट टेस्ट 1' },
      type: 'UNIT_TEST',
      status: 'MARKS_ENTRY',
      gradingSchemeId: scheme,
      startDate: examDate,
      endDate: examDate,
      weightInTerm: 25,
      ...BY,
    })
    .returning({ id: exams.id });

  // One paper per section at the same hour, each in its own room: no section or room clash.
  const schedules = await tx
    .insert(examSchedules)
    .values(
      paper.sections.map((section) => ({
        tenantId,
        examId: exam.id,
        sectionId: section.id,
        subjectId: paper.subjectId,
        component: 'THEORY' as const,
        examDate,
        startTime: '09:00',
        endTime: '10:00',
        maxMarks: 25,
        passMarks: 8,
        room: `Room ${section.label}`,
        ...BY,
      })),
    )
    .returning({ id: examSchedules.id, sectionId: examSchedules.sectionId });

  const first = schedules[0];
  const marked = paper.enrolled
    .filter((s) => s.section.id === first.sectionId)
    .slice(0, Math.floor(STUDENTS_PER_SECTION / 2));
  await tx.insert(examMarks).values(
    marked.map((student, index) => ({
      tenantId,
      examScheduleId: first.id,
      studentId: student.membershipId,
      obtainedMarks: 14 + index * 2,
      isAbsent: false,
      isExempted: false,
      ...BY,
    })),
  );
}
