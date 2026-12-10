/**
 * #646: the reads of a teacher's day (myTeachingDay, myAttendanceTasks, attendanceRegister) and
 * the guardian's phone on listStudentGuardians, for a class teacher with two sections and a
 * timetable, through GraphQL and PostgreSQL. #667: the day's breaks in myTeachingDay.
 */
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import {
  type AbilityRule,
  AttendanceStatus,
  DEFAULT_ROLE_ABILITIES,
  DEFAULT_WORKING_DAYS,
  type DefaultRole,
  ErrorCode,
  GuardianRelationship,
  WEEKDAY_BY_JS_DAY,
  type Weekday,
} from '@roviq/common-types';
import {
  academicYears,
  attendanceEntries,
  attendanceSessions,
  type DrizzleDB,
  guardianProfiles,
  holidays,
  instituteConfigs,
  leaves,
  memberships,
  mkAdminCtx,
  phoneNumbers,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  studentAcademics,
  studentGuardianLinks,
  studentProfiles,
  subjects,
  tenantUserProfiles,
  timetableDayOverrides,
  timetableEntries,
  timetablePeriods,
  timetables,
  userProfiles,
  withAdmin,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  idOfNoRow,
  type TestInstitute,
  type TestTeacher,
} from '@roviq/testing/integration';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import { getInstituteToday } from '../../../common/timezone/index.ts';

const ORIGIN = 'test:teaching-day';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
// Test institutes are in India; the attendance day is the institute's.
const TODAY = getInstituteToday({ timezone: 'Asia/Kolkata' });
const day = (offset: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
function weekdayOf(date: string) {
  const weekday = WEEKDAY_BY_JS_DAY[new Date(`${date}T00:00:00Z`).getUTCDay()];
  assert(weekday);
  return weekday;
}
const WEEKDAY = weekdayOf(TODAY);

const TEACHING_DAY = /* GraphQL */ `
  query MyTeachingDay($date: String!) {
    myTeachingDay(date: $date) {
      periodId
      periodLabel
      periodNumber
      teachingPeriodNumber
      kind
      startTime
      endTime
      sectionId
      sectionLabel
      sectionName
      standardName
      subjectId
      subjectName
      room
      isOverride
    }
  }
`;
const STAFF_DAY = /* GraphQL */ `
  query StaffDaySchedule($date: String!, $teacherId: ID!) {
    staffDaySchedule(date: $date, teacherId: $teacherId) {
      periodId
      kind
      sectionId
    }
  }
`;
const TASKS = /* GraphQL */ `
  query MyAttendanceTasks($date: String!) {
    myAttendanceTasks(date: $date) {
      sectionId
      sectionLabel
      sectionName
      standardName
      academicYearId
      period
      periodLabel
      startTime
      subjectId
      subjectName
      sessionId
      takenByOther
      presentCount
      absentCount
      lateCount
      leaveCount
      totalCount
    }
  }
`;
const REGISTER = /* GraphQL */ `
  query AttendanceRegister($sectionId: ID!, $startDate: String!, $endDate: String!, $period: Int) {
    attendanceRegister(
      sectionId: $sectionId
      startDate: $startDate
      endDate: $endDate
      period: $period
    ) {
      studentId
      date
      status
    }
  }
`;
const ON_LEAVE = /* GraphQL */ `
  query AttendanceStudentsOnLeave($sectionId: ID!, $date: String!) {
    attendanceStudentsOnLeave(sectionId: $sectionId, date: $date)
  }
`;
const GUARDIANS = /* GraphQL */ `
  query ListStudentGuardians($id: ID!) {
    listStudentGuardians(studentProfileId: $id) {
      guardianProfileId
      primaryPhone
    }
  }
`;

interface Actor extends TestTeacher {
  token: string;
}
interface TeachingSlot {
  periodId: string;
  kind: string;
  sectionId: string | null;
}
interface Mark {
  studentId: string;
  date: string;
  status: AttendanceStatus;
}

describe('#646 the reads of a teacher day', () => {
  let app: IntegrationAppResult;
  let inst: TestInstitute;
  let foreign: TestInstitute;
  let teacher: Actor;
  let otherTeacher: Actor;
  let subjectTeacher: Actor;
  let admin: Actor;
  let accountant: Actor;
  let foreignAdmin: Actor;
  let studentA1: Actor;
  let studentA2: Actor;
  let guardianUser: Actor;
  const ids = {
    year: '',
    sectionA1: '',
    sectionA2: '',
    sectionA3: '',
    sessionA2: '',
    maths: '',
    science: '',
    period1: '',
    recess: '',
    period2: '',
    period3: '',
    childProfile: '',
    guardian: '',
    foreignSection: '',
  };
  const phone = `9${String(randomInt(100_000_000, 999_999_999))}`;

  const request = foreignIdRequests({
    httpServer: () => app.httpServer,
    foreignIds: () => [foreign, foreignAdmin, ids.foreignSection],
    specFile: import.meta.filename,
  });

  async function actor(role: DefaultRole, institute: TestInstitute): Promise<Actor> {
    const record = await createTestTeacher(app.db, institute.tenantId);
    const abilities: AbilityRule[] = DEFAULT_ROLE_ABILITIES[role];
    await withAdmin(app.db, mkAdminCtx(ORIGIN), async (tx) => {
      await tx.update(roles).set({ abilities }).where(eq(roles.id, record.roleId));
      await tx
        .update(memberships)
        .set({ abilities: [] })
        .where(eq(memberships.id, record.membershipId));
    });
    return {
      ...record,
      token: createInstituteToken({
        sub: record.userId,
        membershipId: record.membershipId,
        roleId: record.roleId,
        tenantId: institute.tenantId,
      }),
    };
  }

  async function person(tx: DrizzleDB, tenantId: string, userId: string, name: string) {
    await tx.insert(userProfiles).values({ ...BY, userId, firstName: { en: name } });
    await tx
      .insert(tenantUserProfiles)
      .values({ ...BY, tenantId, userId, firstName: { en: name } });
  }

  async function yearWithStandard(tx: DrizzleDB, tenantId: string, active: boolean) {
    const [year] = await tx
      .insert(academicYears)
      .values({
        tenantId,
        label: active ? '2026-27' : '2025-26',
        startDate: active ? '2026-04-01' : '2025-04-01',
        endDate: active ? '2027-03-31' : '2026-03-31',
        isActive: active,
        status: active ? 'ACTIVE' : 'ARCHIVED',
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
        ...BY,
      })
      .returning({ id: standards.id });
    return { yearId: year.id, standardId: standard.id };
  }

  async function section(
    tx: DrizzleDB,
    tenantId: string,
    scope: { yearId: string; standardId: string },
    name: string,
    order: number,
    classTeacherId: string | null,
  ) {
    const [row] = await tx
      .insert(sections)
      .values({
        tenantId,
        academicYearId: scope.yearId,
        standardId: scope.standardId,
        name: { en: name },
        displayLabel: `5-${name}`,
        displayOrder: order,
        classTeacherId,
        ...BY,
      })
      .returning({ id: sections.id });
    return row.id;
  }

  async function enrol(
    tx: DrizzleDB,
    tenantId: string,
    scope: { yearId: string; standardId: string },
    sectionId: string,
    student: Actor,
  ) {
    await person(tx, tenantId, student.userId, 'Student');
    const [profile] = await tx
      .insert(studentProfiles)
      .values({
        tenantId,
        userId: student.userId,
        membershipId: student.membershipId,
        admissionNumber: `TD-${student.membershipId.slice(-6)}`,
        admissionDate: '2026-04-01',
        ...BY,
      })
      .returning({ id: studentProfiles.id });
    await tx.insert(studentAcademics).values({
      tenantId,
      studentProfileId: profile.id,
      academicYearId: scope.yearId,
      standardId: scope.standardId,
      sectionId,
      ...BY,
    });
    return profile.id;
  }

  async function session(
    tx: DrizzleDB,
    values: { sectionId: string; date: string; period: number | null; lecturerId: string },
    marks: [Actor, AttendanceStatus][],
  ) {
    const [row] = await tx
      .insert(attendanceSessions)
      .values({ tenantId: inst.tenantId, academicYearId: ids.year, ...values, ...BY })
      .returning({ id: attendanceSessions.id });
    await tx.insert(attendanceEntries).values(
      marks.map(([student, status]) => ({
        tenantId: inst.tenantId,
        sessionId: row.id,
        studentId: student.membershipId,
        status,
        ...BY,
      })),
    );
    return row.id;
  }

  beforeAll(async () => {
    assert.equal(new URL(process.env.DATABASE_URL_TEST ?? '').pathname, '/roviq_test');
    app = await createIntegrationApp({ modules: [AppModule] });
    inst = await createTestInstitute(app.db);
    foreign = await createTestInstitute(app.db);
    teacher = await actor('class_teacher', inst);
    otherTeacher = await actor('class_teacher', inst);
    subjectTeacher = await actor('subject_teacher', inst);
    admin = await actor('institute_admin', inst);
    accountant = await actor('accountant', inst);
    studentA1 = await actor('student', inst);
    studentA2 = await actor('student', inst);
    guardianUser = await actor('parent', inst);
    foreignAdmin = await actor('institute_admin', foreign);

    await withAdmin(app.db, mkAdminCtx(ORIGIN), async (tx) => {
      const t = inst.tenantId;
      const current = await yearWithStandard(tx, t, true);
      const old = await yearWithStandard(tx, t, false);
      ids.year = current.yearId;
      ids.sectionA1 = await section(tx, t, current, 'A', 1, teacher.membershipId);
      ids.sectionA2 = await section(tx, t, current, 'B', 2, teacher.membershipId);
      ids.sectionA3 = await section(tx, t, current, 'C', 3, otherTeacher.membershipId);
      // A section of a past year the teacher still class-teaches: never a task of today.
      await section(tx, t, old, 'OLD', 1, teacher.membershipId);
      ids.childProfile = await enrol(tx, t, current, ids.sectionA1, studentA1);
      await enrol(tx, t, current, ids.sectionA2, studentA2);

      const [maths, science] = await tx
        .insert(subjects)
        .values([
          { tenantId: t, name: 'Mathematics', ...BY },
          { tenantId: t, name: 'Science', ...BY },
        ])
        .returning({ id: subjects.id });
      ids.maths = maths.id;
      ids.science = science.id;

      const [timetable] = await tx
        .insert(timetables)
        .values({
          tenantId: t,
          academicYearId: ids.year,
          name: { en: 'Main' },
          status: 'ACTIVE',
          effectiveFrom: '2026-04-01',
          effectiveTo: '2027-03-31',
          workingDays: [...WEEKDAY_BY_JS_DAY],
          dayStartTime: '08:00',
          defaultPeriodDurationMins: 40,
          ...BY,
        })
        .returning({ id: timetables.id });
      const periods = await tx
        .insert(timetablePeriods)
        .values(
          (
            [
              ['PERIOD', '1', 1, '08:00', '08:40'],
              ['BREAK', 'Recess', 2, '08:40', '09:00'],
              ['PERIOD', '2', 3, '09:00', '09:40'],
              ['PERIOD', '3', 4, '09:40', '10:20'],
            ] as const
          ).map(([kind, label, sequence, startTime, endTime]) => ({
            tenantId: t,
            timetableId: timetable.id,
            kind,
            label,
            sequence,
            startTime,
            endTime,
            ...BY,
          })),
        )
        .returning({ id: timetablePeriods.id, sequence: timetablePeriods.sequence });
      const bySequence = new Map(periods.map((p) => [p.sequence, p.id]));
      ids.period1 = bySequence.get(1) ?? '';
      ids.recess = bySequence.get(2) ?? '';
      ids.period2 = bySequence.get(3) ?? '';
      ids.period3 = bySequence.get(4) ?? '';
      const cell = (
        sectionId: string,
        periodId: string,
        subjectId: string,
        teacherId: string,
        room: string,
      ) => ({
        tenantId: t,
        timetableId: timetable.id,
        periodId,
        sectionId,
        dayOfWeek: WEEKDAY,
        subjectId,
        teacherId,
        room,
        ...BY,
      });
      await tx.insert(timetableEntries).values([
        cell(ids.sectionA1, ids.period1, ids.maths, teacher.membershipId, '101'),
        cell(ids.sectionA3, ids.period2, ids.maths, otherTeacher.membershipId, '103'),
        cell(ids.sectionA2, ids.period3, ids.science, teacher.membershipId, '102'),
        // Another teacher's lesson the teacher's day must not show.
        cell(ids.sectionA3, ids.period3, ids.science, subjectTeacher.membershipId, '104'),
      ]);
      // Today the teacher takes the other teacher's lesson in section C.
      await tx.insert(timetableDayOverrides).values({
        tenantId: t,
        timetableId: timetable.id,
        date: TODAY,
        sectionId: ids.sectionA3,
        periodId: ids.period2,
        overrideType: 'SUBSTITUTION',
        teacherId: teacher.membershipId,
        originalSubjectId: ids.maths,
        originalTeacherId: otherTeacher.membershipId,
        ...BY,
      });

      ids.sessionA2 = await session(
        tx,
        { sectionId: ids.sectionA2, date: TODAY, period: null, lecturerId: admin.membershipId },
        [[studentA2, AttendanceStatus.ABSENT]],
      );
      await session(
        tx,
        { sectionId: ids.sectionA1, date: day(-2), period: null, lecturerId: teacher.membershipId },
        [[studentA1, AttendanceStatus.ABSENT]],
      );
      await session(
        tx,
        { sectionId: ids.sectionA1, date: day(-1), period: null, lecturerId: teacher.membershipId },
        [[studentA1, AttendanceStatus.PRESENT]],
      );
      await session(
        tx,
        { sectionId: ids.sectionA1, date: day(-2), period: 3, lecturerId: teacher.membershipId },
        [[studentA1, AttendanceStatus.LATE]],
      );
      await tx.insert(holidays).values({
        tenantId: t,
        name: { en: 'Founders Day' },
        type: 'NATIONAL',
        startDate: day(1),
        endDate: day(1),
        ...BY,
      });

      const leave = { tenantId: t, type: 'MEDICAL' as const, reason: 'Fever', ...BY };
      await tx.insert(leaves).values([
        {
          ...leave,
          userId: studentA1.membershipId,
          startDate: day(2),
          endDate: day(3),
          status: 'APPROVED',
        },
        {
          ...leave,
          userId: studentA1.membershipId,
          startDate: day(5),
          endDate: day(5),
          status: 'PENDING',
        },
        {
          ...leave,
          userId: studentA1.membershipId,
          startDate: day(6),
          endDate: day(6),
          status: 'REJECTED',
        },
        {
          ...leave,
          userId: studentA2.membershipId,
          startDate: day(2),
          endDate: day(2),
          status: 'APPROVED',
        },
      ]);

      await person(tx, t, guardianUser.userId, 'Guardian');
      const [guardian] = await tx
        .insert(guardianProfiles)
        .values({
          tenantId: t,
          userId: guardianUser.userId,
          membershipId: guardianUser.membershipId,
          ...BY,
        })
        .returning({ id: guardianProfiles.id });
      ids.guardian = guardian.id;
      await tx.insert(studentGuardianLinks).values({
        tenantId: t,
        guardianProfileId: guardian.id,
        studentProfileId: ids.childProfile,
        relationship: GuardianRelationship.MOTHER,
        ...BY,
      });
      await tx.insert(phoneNumbers).values({
        userId: guardianUser.userId,
        countryCode: '+91',
        number: phone,
        isPrimary: true,
        ...BY,
      });

      const foreignScope = await yearWithStandard(tx, foreign.tenantId, true);
      ids.foreignSection = await section(tx, foreign.tenantId, foreignScope, 'F', 1, null);
      await tx
        .insert(instituteConfigs)
        .values({ tenantId: foreign.tenantId, attendanceType: 'LECTURE_WISE', ...BY });
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  describe('myTeachingDay', () => {
    it("should list the teacher's own slots of the day in time order, with names, the day's substitution and the break between them", async () => {
      const res = await request({
        query: TEACHING_DAY,
        variables: { date: TODAY },
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      const standardName = { en: 'Class 5' };
      expect(res.data).toEqual({
        myTeachingDay: [
          {
            periodId: ids.period1,
            periodLabel: '1',
            periodNumber: 1,
            teachingPeriodNumber: 1,
            kind: 'PERIOD',
            startTime: '08:00:00',
            endTime: '08:40:00',
            sectionId: ids.sectionA1,
            sectionLabel: '5-A',
            sectionName: { en: 'A' },
            standardName,
            subjectId: ids.maths,
            subjectName: 'Mathematics',
            room: '101',
            isOverride: false,
          },
          {
            periodId: ids.recess,
            periodLabel: 'Recess',
            periodNumber: 2,
            teachingPeriodNumber: null,
            kind: 'BREAK',
            startTime: '08:40:00',
            endTime: '09:00:00',
            sectionId: null,
            sectionLabel: null,
            sectionName: null,
            standardName: null,
            subjectId: null,
            subjectName: null,
            room: null,
            isOverride: false,
          },
          {
            periodId: ids.period2,
            periodLabel: '2',
            periodNumber: 3,
            teachingPeriodNumber: 2,
            kind: 'PERIOD',
            startTime: '09:00:00',
            endTime: '09:40:00',
            sectionId: ids.sectionA3,
            sectionLabel: '5-C',
            sectionName: { en: 'C' },
            standardName,
            subjectId: ids.maths,
            subjectName: 'Mathematics',
            room: '103',
            isOverride: true,
          },
          {
            periodId: ids.period3,
            periodLabel: '3',
            periodNumber: 4,
            teachingPeriodNumber: 3,
            kind: 'PERIOD',
            startTime: '09:40:00',
            endTime: '10:20:00',
            sectionId: ids.sectionA2,
            sectionLabel: '5-B',
            sectionName: { en: 'B' },
            standardName,
            subjectId: ids.science,
            subjectName: 'Science',
            room: '102',
            isOverride: false,
          },
        ],
      });
    });

    it('should leave out the lesson another teacher substitutes', async () => {
      const res = await request<{ myTeachingDay: TeachingSlot[] }>({
        query: TEACHING_DAY,
        variables: { date: TODAY },
        token: otherTeacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data?.myTeachingDay).toEqual([]);
    });

    it("should give another teacher the day's break with only that teacher's own lesson", async () => {
      const res = await request<{ myTeachingDay: TeachingSlot[] }>({
        query: TEACHING_DAY,
        variables: { date: TODAY },
        token: subjectTeacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(
        res.data?.myTeachingDay.map((slot) => [slot.periodId, slot.kind, slot.sectionId]),
      ).toEqual([
        [ids.recess, 'BREAK', null],
        [ids.period3, 'PERIOD', ids.sectionA3],
      ]);
    });

    it("should keep staffDaySchedule to the teacher's own lessons, without the break", async () => {
      const res = await request<{ staffDaySchedule: TeachingSlot[] }>({
        query: STAFF_DAY,
        variables: { date: TODAY, teacherId: teacher.membershipId },
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data?.staffDaySchedule).toEqual([
        { periodId: ids.period1, kind: 'PERIOD', sectionId: ids.sectionA1 },
        { periodId: ids.period2, kind: 'PERIOD', sectionId: ids.sectionA3 },
        { periodId: ids.period3, kind: 'PERIOD', sectionId: ids.sectionA2 },
      ]);
    });

    it('should refuse a role that cannot read timetables', async () => {
      const res = await request({
        query: TEACHING_DAY,
        variables: { date: TODAY },
        token: accountant.token,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });
  });

  describe('myAttendanceTasks', () => {
    it("should list the teacher's sections of the active year, with a session another lecturer opened", async () => {
      const res = await request({ query: TASKS, variables: { date: TODAY }, token: teacher.token });

      expect(res.errors).toBeUndefined();
      const common = {
        standardName: { en: 'Class 5' },
        academicYearId: ids.year,
        period: null,
        periodLabel: null,
        startTime: null,
        subjectId: null,
        subjectName: null,
        totalCount: 1,
      };
      expect(res.data).toEqual({
        myAttendanceTasks: [
          {
            ...common,
            sectionId: ids.sectionA1,
            sectionLabel: '5-A',
            sectionName: { en: 'A' },
            sessionId: null,
            takenByOther: false,
            presentCount: null,
            absentCount: null,
            lateCount: null,
            leaveCount: null,
          },
          {
            ...common,
            sectionId: ids.sectionA2,
            sectionLabel: '5-B',
            sectionName: { en: 'B' },
            sessionId: ids.sessionA2,
            takenByOther: true,
            presentCount: 0,
            absentCount: 1,
            lateCount: 0,
            leaveCount: 0,
          },
        ],
      });
    });

    it('should give the lecturer who opened the session a task not taken by another', async () => {
      const res = await request<{
        myAttendanceTasks: Array<{ sectionId: string; takenByOther: boolean }>;
      }>({ query: TASKS, variables: { date: TODAY }, token: admin.token });

      expect(res.errors).toBeUndefined();
      expect(
        res.data?.myAttendanceTasks.map((task) => [task.sectionId, task.takenByOther]),
      ).toEqual([
        [ids.sectionA1, false],
        [ids.sectionA2, false],
        [ids.sectionA3, false],
      ]);
    });

    it('should return no task on a holiday', async () => {
      const res = await request({
        query: TASKS,
        variables: { date: day(1) },
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data).toEqual({ myAttendanceTasks: [] });
    });

    it('should refuse an institute that takes attendance per lecture', async () => {
      const res = await request({
        query: TASKS,
        variables: { date: TODAY },
        token: foreignAdmin.token,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.UNPROCESSABLE_ENTITY);
    });

    it('should refuse a role that cannot read attendance', async () => {
      const res = await request({
        query: TASKS,
        variables: { date: TODAY },
        token: accountant.token,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });
  });

  describe('attendanceRegister', () => {
    const range = { startDate: day(-5), endDate: TODAY };

    it("should return the marks of the section's whole-day sessions only", async () => {
      const res = await request({
        query: REGISTER,
        variables: { sectionId: ids.sectionA1, ...range },
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data).toEqual({
        attendanceRegister: [
          { studentId: studentA1.membershipId, date: day(-2), status: 'ABSENT' },
          { studentId: studentA1.membershipId, date: day(-1), status: 'PRESENT' },
        ],
      });
    });

    it('should return the marks of one period only', async () => {
      const res = await request<{ attendanceRegister: Mark[] }>({
        query: REGISTER,
        variables: { sectionId: ids.sectionA1, ...range, period: 3 },
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data?.attendanceRegister).toEqual([
        { studentId: studentA1.membershipId, date: day(-2), status: 'LATE' },
      ]);
    });

    it('should take a range of 31 days and refuse one of 32', async () => {
      const ok = await request<{ attendanceRegister: Mark[] }>({
        query: REGISTER,
        variables: { sectionId: ids.sectionA1, startDate: day(-30), endDate: TODAY },
        token: teacher.token,
      });
      const tooLong = await request({
        query: REGISTER,
        variables: { sectionId: ids.sectionA1, startDate: day(-31), endDate: TODAY },
        token: teacher.token,
      });

      expect(ok.errors).toBeUndefined();
      expect(ok.data?.attendanceRegister.length).toBe(2);
      expect(tooLong.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it("should answer a section outside the teacher's rows like a section of no row", async () => {
      const outside = await gqlRequest(app.httpServer, {
        query: REGISTER,
        variables: { sectionId: ids.sectionA3, ...range },
        token: teacher.token,
      });
      const missingId = idOfNoRow();
      const missing = await gqlRequest(app.httpServer, {
        query: REGISTER,
        variables: { sectionId: missingId, ...range },
        token: teacher.token,
      });

      expect(outside.data).toBeNull();
      expect(missing.data).toBeNull();
      expect(outside.errors?.map((e) => [e.extensions?.code, e.message])).toEqual([
        [ErrorCode.SECTION_NOT_FOUND, `Section ${ids.sectionA3} not found`],
      ]);
      expect(missing.errors?.map((e) => [e.extensions?.code, e.message])).toEqual([
        [ErrorCode.SECTION_NOT_FOUND, `Section ${missingId} not found`],
      ]);
    });

    it('should answer a section of another institute like a section of no row', async () => {
      const res = await request({
        query: REGISTER,
        variables: { sectionId: ids.foreignSection, ...range },
        token: admin.token,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.SECTION_NOT_FOUND);
    });

    it('should refuse a role that cannot read attendance', async () => {
      const res = await request({
        query: REGISTER,
        variables: { sectionId: ids.sectionA1, ...range },
        token: accountant.token,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });
  });

  describe('attendanceStudentsOnLeave', () => {
    const onLeave = (sectionId: string, date: string, token: string) =>
      request<{ attendanceStudentsOnLeave: string[] }>({
        query: ON_LEAVE,
        variables: { sectionId, date },
        token,
      });

    it("should return the section's students with an approved leave covering the date", async () => {
      const first = await onLeave(ids.sectionA1, day(2), teacher.token);
      const last = await onLeave(ids.sectionA1, day(3), teacher.token);

      expect(first.errors).toBeUndefined();
      expect(first.data).toEqual({ attendanceStudentsOnLeave: [studentA1.membershipId] });
      expect(last.data).toEqual({ attendanceStudentsOnLeave: [studentA1.membershipId] });
    });

    it('should leave out a date outside the leave and a leave that is not approved', async () => {
      const after = await onLeave(ids.sectionA1, day(4), teacher.token);
      const pending = await onLeave(ids.sectionA1, day(5), teacher.token);
      const rejected = await onLeave(ids.sectionA1, day(6), teacher.token);

      expect(after.data).toEqual({ attendanceStudentsOnLeave: [] });
      expect(pending.data).toEqual({ attendanceStudentsOnLeave: [] });
      expect(rejected.data).toEqual({ attendanceStudentsOnLeave: [] });
    });

    it("should answer a section outside the teacher's rows like a section of no row", async () => {
      const outside = await gqlRequest(app.httpServer, {
        query: ON_LEAVE,
        variables: { sectionId: ids.sectionA3, date: day(2) },
        token: teacher.token,
      });
      const missingId = idOfNoRow();
      const missing = await gqlRequest(app.httpServer, {
        query: ON_LEAVE,
        variables: { sectionId: missingId, date: day(2) },
        token: teacher.token,
      });

      expect(outside.data).toBeNull();
      expect(missing.data).toBeNull();
      expect(outside.errors?.map((e) => [e.extensions?.code, e.message])).toEqual([
        [ErrorCode.SECTION_NOT_FOUND, `Section ${ids.sectionA3} not found`],
      ]);
      expect(missing.errors?.map((e) => [e.extensions?.code, e.message])).toEqual([
        [ErrorCode.SECTION_NOT_FOUND, `Section ${missingId} not found`],
      ]);
    });

    it('should answer a section of another institute like a section of no row', async () => {
      const res = await onLeave(ids.foreignSection, day(2), admin.token);

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.SECTION_NOT_FOUND);
    });

    it('should refuse a guardian, a student and a role without attendance', async () => {
      const guardian = await onLeave(ids.sectionA1, day(2), guardianUser.token);
      const student = await onLeave(ids.sectionA1, day(2), studentA1.token);
      const office = await onLeave(ids.sectionA1, day(2), accountant.token);

      expect(guardian.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
      expect(student.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
      expect(office.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });

    it('should refuse a date that is not a calendar date', async () => {
      const res = await onLeave(ids.sectionA1, '2026-02-30', teacher.token);

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.VALIDATION_FAILED);
    });
  });

  describe('listStudentGuardians', () => {
    it("should give the section's class teacher the guardian's primary phone", async () => {
      const res = await request({
        query: GUARDIANS,
        variables: { id: ids.childProfile },
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data).toEqual({
        listStudentGuardians: [{ guardianProfileId: ids.guardian, primaryPhone: phone }],
      });
    });

    it('should still refuse a role that cannot read guardians', async () => {
      const res = await request({
        query: GUARDIANS,
        variables: { id: ids.childProfile },
        token: accountant.token,
      });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });
  });

  describe('working days', () => {
    const WORKING_DAYS = /* GraphQL */ `query { attendanceWorkingDays }`;
    const OPEN = /* GraphQL */ `
      mutation Open($s: ID!, $y: ID!, $d: String!, $l: ID!) {
        openAttendanceSession(
          input: { sectionId: $s, academicYearId: $y, date: $d, lecturerId: $l }
        ) {
          id
          date
        }
      }
    `;
    const OFF_DAY = day(-3);
    const setWorkingDays = (days: Weekday[]) =>
      withAdmin(app.db, mkAdminCtx(ORIGIN), (tx) =>
        tx
          .update(timetables)
          .set({ workingDays: days })
          .where(eq(timetables.tenantId, inst.tenantId)),
      );
    const sessionsOn = (date: string) =>
      withAdmin(app.db, mkAdminCtx(ORIGIN), (tx) =>
        tx
          .select({ id: attendanceSessions.id })
          .from(attendanceSessions)
          .where(
            and(eq(attendanceSessions.sectionId, ids.sectionA1), eq(attendanceSessions.date, date)),
          ),
      );
    const open = (actor: Actor, date: string) =>
      request<{ openAttendanceSession: { id: string; date: string } }>({
        query: OPEN,
        variables: { s: ids.sectionA1, y: ids.year, d: date, l: teacher.membershipId },
        token: actor.token,
      });

    beforeAll(async () => {
      await setWorkingDays(WEEKDAY_BY_JS_DAY.filter((weekday) => weekday !== weekdayOf(OFF_DAY)));
    });
    afterAll(async () => {
      await setWorkingDays([...WEEKDAY_BY_JS_DAY]);
    });

    it('should list the working days of the active timetable', async () => {
      const res = await request<{ attendanceWorkingDays: Weekday[] }>({
        query: WORKING_DAYS,
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect([...(res.data?.attendanceWorkingDays ?? [])].sort()).toEqual(
        WEEKDAY_BY_JS_DAY.filter((weekday) => weekday !== weekdayOf(OFF_DAY)).sort(),
      );
    });

    it('should list Monday to Saturday for an institute without an active timetable', async () => {
      const res = await request({ query: WORKING_DAYS, token: foreignAdmin.token });

      expect(res.errors).toBeUndefined();
      expect(res.data).toEqual({ attendanceWorkingDays: [...DEFAULT_WORKING_DAYS] });
    });

    it('should refuse a role that cannot read timetables', async () => {
      const res = await request({ query: WORKING_DAYS, token: accountant.token });

      expect(res.errors?.[0]?.extensions?.code).toBe(ErrorCode.FORBIDDEN);
    });

    it('should refuse to open a weekday the timetable does not run, for a teacher and an admin', async () => {
      for (const actor of [teacher, admin]) {
        const res = await open(actor, OFF_DAY);
        expect(res.errors?.map((error) => error.extensions?.code)).toEqual([
          ErrorCode.ATTENDANCE_NOT_WORKING_DAY,
        ]);
      }
      expect(await sessionsOn(OFF_DAY)).toEqual([]);
    });

    it('should return no task on a weekday the timetable does not run', async () => {
      const res = await request({
        query: TASKS,
        variables: { date: OFF_DAY },
        token: teacher.token,
      });

      expect(res.errors).toBeUndefined();
      expect(res.data).toEqual({ myAttendanceTasks: [] });
    });

    it('should open a weekday the timetable runs', async () => {
      const res = await open(teacher, day(-4));

      expect(res.errors).toBeUndefined();
      expect(res.data?.openAttendanceSession.date).toBe(day(-4));
      expect(await sessionsOn(day(-4))).toEqual([{ id: res.data?.openAttendanceSession.id }]);
    });
  });
});
