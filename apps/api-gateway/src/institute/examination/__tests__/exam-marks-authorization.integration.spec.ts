/**
 * ROV-339: a subject teacher enters marks and topic assessments only for the (section, subject)
 * pairs of their active timetable, and does not run exams; the roles that run exams keep both.
 * ROV-409: a subject teacher reads the marks sheet and the results only of the sections they
 * teach; the roles that run exams read every section.
 */
import assert from 'node:assert';
import {
  type AbilityRule,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  ErrorCode,
} from '@roviq/common-types';
import {
  academicYears,
  examMarks,
  examSchedules,
  examTopicAssessments,
  memberships,
  roles,
  SYSTEM_USER_ID,
  sections,
  standards,
  subjects,
  subjectTopics,
  timetableEntries,
  timetablePeriods,
  timetables,
} from '@roviq/database';
import {
  createInstituteToken,
  createIntegrationApp,
  createTestInstitute,
  createTestTeacher,
  gqlRequest,
  type IntegrationAppResult,
  type TestInstitute,
} from '@roviq/testing/integration';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foreignIdRequests } from '../../../__tests__/foreign-id-requests.ts';
import { AppModule } from '../../../app/app.module.ts';
import {
  asAdmin,
  type ExamFixture,
  examSnapshot,
  setUpExamFixture,
} from './examination-foreign-id.fixture.ts';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const ENTER_MARKS = 'mutation ($input: EnterMarksInput!) { enterExamMarks(input: $input) }';
const ENTER_TOPICS =
  'mutation ($input: EnterTopicAssessmentsInput!) { enterTopicAssessments(input: $input) }';
const ENTER_CO =
  'mutation ($input: EnterCoScholasticInput!) { enterCoScholasticAssessments(input: $input) }';
const byId = (operation: string) => `mutation ($id: ID!) { ${operation}(id: $id) { id } }`;
const MARKS_SHEET =
  'query ($id: ID!) { examMarksSheet(examScheduleId: $id) { rows { studentId } } }';
const RESULTS = /* GraphQL */ `
  query ($examId: ID!, $sectionId: ID!) {
    examResults(examId: $examId, sectionId: $sectionId) {
      studentId
    }
  }
`;

const TASKS = /* GraphQL */ `
  query {
    myMarksEntryTasks {
      examScheduleId
      examId
      sectionId
      subjectId
      component
      maxMarks
      studentCount
      enteredCount
    }
  }
`;
const RESULT_PARTS = /* GraphQL */ `
  query ($examId: ID!, $sectionId: ID!) {
    examResults(examId: $examId, sectionId: $sectionId) {
      studentId
      subjects {
        subjectId
        components {
          component
          maxMarks
          obtainedMarks
          isAbsent
          isExempted
        }
      }
    }
  }
`;

const SECTIONS = /* GraphQL */ `
  query {
    myMarksSections {
      sectionId
      academicYearId
      sectionLabel
      sectionName
      standardName
    }
  }
`;

describe('marks entry by subject and section (ROV-339)', () => {
  let app: IntegrationAppResult;
  let inst: TestInstitute;
  let other: TestInstitute;
  let fx: ExamFixture;
  let foreign: ExamFixture;
  let teacherToken: string;
  /** A class teacher with a period of `fx.subjectId` in `fx.sectionId`. */
  let classTeacherToken: string;
  /** Papers of the exam in MARKS_ENTRY, beside `fx.marksScheduleId` (section, subject). */
  let otherSubjectScheduleId: string;
  let otherSectionScheduleId: string;
  let otherSubjectTopicId: string;
  /** A section of the institute where the teacher has no period, and its paper of the exam. */
  let untaughtSectionId: string;
  let untaughtScheduleId: string;

  const actor = async (role: DefaultRole, institute = inst, abilities?: AbilityRule[]) => {
    const person = await createTestTeacher(app.db, institute.tenantId);
    await asAdmin(app.db, async (tx) => {
      await tx
        .update(roles)
        .set({ abilities: abilities ?? DEFAULT_ROLE_ABILITIES[role] })
        .where(eq(roles.id, person.roleId));
      await tx
        .update(memberships)
        .set({ abilities: [] })
        .where(eq(memberships.id, person.membershipId));
    });
    return {
      ...person,
      token: createInstituteToken({
        sub: person.userId,
        tenantId: institute.tenantId,
        membershipId: person.membershipId,
        roleId: person.roleId,
      }),
    };
  };

  const addTimetable = (
    name: string,
    status: 'ACTIVE' | 'DRAFT',
    cells: { teacherId: string; sectionId: string; subjectId: string | null }[],
  ) =>
    asAdmin(app.db, async (tx) => {
      const [timetable] = await tx
        .insert(timetables)
        .values({
          tenantId: inst.tenantId,
          academicYearId: fx.yearId,
          name: { en: name },
          status,
          effectiveFrom: '2026-04-01',
          effectiveTo: '2027-03-31',
          dayStartTime: '08:00',
          defaultPeriodDurationMins: 40,
          ...BY,
        })
        .returning({ id: timetables.id });
      const periods = await tx
        .insert(timetablePeriods)
        .values(
          cells.map((_, i) => ({
            tenantId: inst.tenantId,
            timetableId: timetable.id,
            kind: 'PERIOD' as const,
            label: String(i + 1),
            sequence: i + 1,
            startTime: `${8 + i}:00`,
            endTime: `${8 + i}:40`,
            ...BY,
          })),
        )
        .returning({ id: timetablePeriods.id });
      await tx.insert(timetableEntries).values(
        cells.map((cell, i) => ({
          tenantId: inst.tenantId,
          timetableId: timetable.id,
          periodId: periods[i].id,
          dayOfWeek: 'MONDAY' as const,
          ...cell,
          ...BY,
        })),
      );
    });

  const snapshot = () =>
    examSnapshot(app.db, [inst.tenantId, other.tenantId], [], [inst.userId, other.userId]);

  const send = (query: string, variables: Record<string, unknown>, token: string) =>
    gqlRequest<Record<string, unknown>>(app.httpServer, { query, variables, token });

  const foreignRequest = foreignIdRequests({
    httpServer: () => app.httpServer,
    foreignIds: () => [other, foreign],
    specFile: import.meta.filename,
  });

  const refused = async (
    query: string,
    variables: Record<string, unknown>,
    token: string,
    code: string = ErrorCode.FORBIDDEN,
  ) => {
    const before = await snapshot();
    const res = await send(query, variables, token);
    expect(res.errors?.[0]?.extensions?.code).toBe(code);
    expect(await snapshot()).toEqual(before);
  };

  const marks = (...papers: string[]) => ({
    input: {
      examId: fx.marksExamId,
      marks: papers.map((examScheduleId) => ({
        examScheduleId,
        studentId:
          examScheduleId === otherSectionScheduleId
            ? fx.otherStudent.membershipId
            : fx.student.membershipId,
        obtainedMarks: 61,
      })),
    },
  });

  const topics = (examScheduleId: string, subjectTopicId: string) => ({
    input: {
      assessments: [
        {
          examScheduleId,
          studentId:
            examScheduleId === otherSectionScheduleId
              ? fx.otherStudent.membershipId
              : fx.student.membershipId,
          subjectTopicId,
          competencyLevel: 'ADVANCED',
        },
      ],
    },
  });

  const coScholastic = () => ({
    input: {
      assessments: [
        {
          coScholasticAreaId: fx.areaId,
          studentId: fx.student.membershipId,
          examTermId: fx.termId,
          grade: 'E',
        },
      ],
    },
  });

  beforeAll(async () => {
    app = await createIntegrationApp({ modules: [AppModule] });
    inst = await createTestInstitute(app.db);
    other = await createTestInstitute(app.db);
    fx = await setUpExamFixture(app.db, inst);
    foreign = await setUpExamFixture(app.db, other);
    const teacher = await actor('subject_teacher');
    teacherToken = teacher.token;
    const classTeacher = await actor('class_teacher');
    classTeacherToken = classTeacher.token;

    const otherSubjectId = await asAdmin(app.db, async (tx) => {
      const [subject] = await tx
        .insert(subjects)
        .values({ tenantId: inst.tenantId, name: 'Science', ...BY })
        .returning({ id: subjects.id });
      const [topic] = await tx
        .insert(subjectTopics)
        .values({
          tenantId: inst.tenantId,
          subjectId: subject.id,
          standardId: fx.standardId,
          name: { en: 'Light' },
          ...BY,
        })
        .returning({ id: subjectTopics.id });
      otherSubjectTopicId = topic.id;
      const addPaper = async (sectionId: string, subjectId: string) => {
        const [paper] = await tx
          .insert(examSchedules)
          .values({
            tenantId: inst.tenantId,
            examId: fx.marksExamId,
            sectionId,
            subjectId,
            component: 'THEORY',
            examDate: '2026-12-11',
            maxMarks: 100,
            ...BY,
          })
          .returning({ id: examSchedules.id });
        return paper.id;
      };
      otherSubjectScheduleId = await addPaper(fx.sectionId, subject.id);
      otherSectionScheduleId = await addPaper(fx.otherSectionId, fx.subjectId);
      const [untaught] = await tx
        .insert(sections)
        .values({
          tenantId: inst.tenantId,
          standardId: fx.standardId,
          academicYearId: fx.yearId,
          name: { en: 'C' },
          displayLabel: 'Class 5-C',
          capacity: 40,
          ...BY,
        })
        .returning({ id: sections.id });
      untaughtSectionId = untaught.id;
      untaughtScheduleId = await addPaper(untaught.id, fx.subjectId);
      return subject.id;
    });

    await addTimetable('Running', 'ACTIVE', [
      { teacherId: teacher.membershipId, sectionId: fx.sectionId, subjectId: fx.subjectId },
      // A period without a subject gives no subject of that section.
      { teacherId: teacher.membershipId, sectionId: fx.otherSectionId, subjectId: null },
      { teacherId: classTeacher.membershipId, sectionId: fx.sectionId, subjectId: fx.subjectId },
    ]);
    // A draft timetable gives nothing.
    await addTimetable('Next term', 'DRAFT', [
      { teacherId: teacher.membershipId, sectionId: fx.sectionId, subjectId: otherSubjectId },
      { teacherId: teacher.membershipId, sectionId: fx.otherSectionId, subjectId: fx.subjectId },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('a subject teacher', () => {
    it('enterExamMarks saves marks of their subject in their section', async () => {
      const res = await send(ENTER_MARKS, marks(fx.marksScheduleId), teacherToken);

      expect(res.errors).toBeUndefined();
      expect(res.data?.enterExamMarks).toBe(1);
      const [row] = await asAdmin(app.db, (tx) =>
        tx
          .select({ obtainedMarks: examMarks.obtainedMarks })
          .from(examMarks)
          .where(
            and(
              eq(examMarks.examScheduleId, fx.marksScheduleId),
              eq(examMarks.studentId, fx.student.membershipId),
            ),
          ),
      );
      expect(Number(row.obtainedMarks)).toBe(61);
    });

    it('enterExamMarks refuses another subject in the same section', () =>
      refused(ENTER_MARKS, marks(otherSubjectScheduleId), teacherToken));

    it('enterExamMarks refuses the same subject in another section', () =>
      refused(ENTER_MARKS, marks(otherSectionScheduleId), teacherToken));

    it('enterExamMarks stores nothing when one row of several is refused', () =>
      refused(ENTER_MARKS, marks(fx.marksScheduleId, otherSubjectScheduleId), teacherToken));

    it('enterExamMarks refuses an exam and a paper of another institute', async () => {
      await refused(
        ENTER_MARKS,
        {
          input: {
            examId: foreign.marksExamId,
            marks: [
              {
                examScheduleId: foreign.marksScheduleId,
                studentId: foreign.student.membershipId,
                obtainedMarks: 1,
              },
            ],
          },
        },
        teacherToken,
        ErrorCode.EXAM_NOT_FOUND,
      );
      await refused(
        ENTER_MARKS,
        marks(foreign.marksScheduleId),
        teacherToken,
        ErrorCode.EXAM_INVALID_CONFIG,
      );
    });

    it('enterTopicAssessments saves an assessment of their subject in their section', async () => {
      const res = await send(ENTER_TOPICS, topics(fx.marksScheduleId, fx.topicId), teacherToken);

      expect(res.errors).toBeUndefined();
      const [row] = await asAdmin(app.db, (tx) =>
        tx
          .select({ level: examTopicAssessments.competencyLevel })
          .from(examTopicAssessments)
          .where(
            and(
              eq(examTopicAssessments.examScheduleId, fx.marksScheduleId),
              eq(examTopicAssessments.subjectTopicId, fx.topicId),
            ),
          ),
      );
      expect(row.level).toBe('ADVANCED');
    });

    it('enterTopicAssessments refuses another subject and another section', async () => {
      await refused(
        ENTER_TOPICS,
        topics(otherSubjectScheduleId, otherSubjectTopicId),
        teacherToken,
      );
      await refused(ENTER_TOPICS, topics(otherSectionScheduleId, fx.topicId), teacherToken);
    });

    it("enterTopicAssessments refuses a topic of another subject on the teacher's own paper", () =>
      refused(
        ENTER_TOPICS,
        topics(fx.marksScheduleId, otherSubjectTopicId),
        teacherToken,
        ErrorCode.NOT_FOUND,
      ));

    it('enterCoScholasticAssessments is refused: the grade has no subject', () =>
      refused(ENTER_CO, coScholastic(), teacherToken));

    it.each([
      ['scheduleExam', () => fx.draftExamId],
      ['openExamMarksEntry', () => fx.scheduledExamId],
      ['lockExam', () => fx.marksExamId],
      ['publishExamResults', () => fx.lockedExamId],
      ['archiveExam', () => fx.draftExamId],
      ['unarchiveExam', () => fx.archivedExamId],
      ['restoreExam', () => fx.deletedExamId],
    ])('%s is refused', (operation, id) => refused(byId(operation), { id: id() }, teacherToken));

    it('creating, changing and deleting an exam and its papers are refused', async () => {
      await refused(
        'mutation ($input: CreateExamInput!) { createExam(input: $input) { id } }',
        {
          input: {
            academicYearId: fx.yearId,
            examTermId: fx.termId,
            name: { en: 'Surprise test' },
            type: 'UNIT_TEST',
          },
        },
        teacherToken,
      );
      await refused(
        'mutation ($id: ID!) { updateExam(id: $id, input: { description: "x" }) { id } }',
        { id: fx.draftExamId },
        teacherToken,
      );
      await refused(
        'mutation ($id: ID!) { deleteExam(id: $id) }',
        { id: fx.spareExamId },
        teacherToken,
      );
      await refused(
        'mutation ($id: ID!) { updateExamSchedule(id: $id, input: { maxMarks: 10 }) { id } }',
        { id: fx.spareScheduleId },
        teacherToken,
      );
      await refused(
        'mutation ($id: ID!) { removeExamSchedule(id: $id) }',
        { id: fx.spareScheduleId },
        teacherToken,
      );
    });

    it('reads the exams', async () => {
      const res = await send(
        'query ($id: ID!) { exam(id: $id) { id } }',
        { id: fx.marksExamId },
        teacherToken,
      );

      expect(res.data).toEqual({ exam: { id: fx.marksExamId } });
    });

    it('a teacher with no period in an active timetable enters no marks', async () => {
      const idle = await actor('subject_teacher');

      await refused(ENTER_MARKS, marks(fx.marksScheduleId), idle.token);
    });
  });

  describe('reading marks and results (ROV-409)', () => {
    const sheetOf = (id: string) => ({ id });
    const resultsOf = (sectionId: string, examId = fx.marksExamId) => ({ examId, sectionId });

    it('a subject teacher reads the marks sheet and the results of a section they teach', async () => {
      const sheet = await send(MARKS_SHEET, sheetOf(fx.marksScheduleId), teacherToken);
      expect(sheet.errors).toBeUndefined();
      expect(sheet.data?.examMarksSheet).toEqual({
        rows: [{ studentId: fx.student.membershipId }],
      });

      const results = await send(RESULTS, resultsOf(fx.sectionId), teacherToken);
      expect(results.errors).toBeUndefined();
      expect(results.data?.examResults).toEqual([{ studentId: fx.student.membershipId }]);
    });

    it('a subject teacher reads every paper of a section they teach, of any subject', async () => {
      const res = await send(MARKS_SHEET, sheetOf(otherSubjectScheduleId), teacherToken);

      expect(res.errors).toBeUndefined();
      expect(res.data?.examMarksSheet).toEqual({
        rows: [{ studentId: fx.student.membershipId }],
      });
    });

    it('a subject teacher is refused the marks sheet and the results of a section they do not teach', async () => {
      await refused(MARKS_SHEET, sheetOf(untaughtScheduleId), teacherToken);
      await refused(RESULTS, resultsOf(untaughtSectionId), teacherToken);
    });

    it('a teacher with no period in an active timetable reads no marks', async () => {
      const idle = await actor('subject_teacher');

      await refused(MARKS_SHEET, sheetOf(fx.marksScheduleId), idle.token);
      await refused(RESULTS, resultsOf(fx.sectionId), idle.token);
    });

    it.each([
      ['a class teacher', 'class_teacher' as const, undefined],
      [
        'a role that holds only read Exam',
        'subject_teacher' as const,
        [{ action: 'read', subject: 'Exam' }] satisfies AbilityRule[],
      ],
    ])('%s is refused both', async (_who, role, abilities) => {
      const { token } = await actor(role, inst, abilities);

      await refused(MARKS_SHEET, sheetOf(fx.marksScheduleId), token);
      await refused(RESULTS, resultsOf(fx.sectionId), token);
    });

    it.each(['exam_coordinator', 'principal'] as const)(
      '%s reads the marks sheet and the results of every section',
      async (role) => {
        const { token } = await actor(role);

        for (const [scheduleId, studentId] of [
          [fx.marksScheduleId, fx.student.membershipId],
          [otherSectionScheduleId, fx.otherStudent.membershipId],
        ]) {
          const res = await send(MARKS_SHEET, sheetOf(scheduleId), token);
          expect(res.errors).toBeUndefined();
          expect(res.data?.examMarksSheet).toEqual({ rows: [{ studentId }] });
        }
        const untaught = await send(MARKS_SHEET, sheetOf(untaughtScheduleId), token);
        expect(untaught.errors).toBeUndefined();
        expect(untaught.data?.examMarksSheet).toEqual({ rows: [] });

        for (const [sectionId, students] of [
          [fx.sectionId, [{ studentId: fx.student.membershipId }]],
          [fx.otherSectionId, [{ studentId: fx.otherStudent.membershipId }]],
          [untaughtSectionId, []],
        ] as const) {
          const res = await send(RESULTS, resultsOf(sectionId), token);
          expect(res.errors).toBeUndefined();
          expect(res.data?.examResults).toEqual(students);
        }
      },
    );

    describe('ids of another institute', () => {
      const foreignRefused = async (
        query: string,
        variables: Record<string, unknown>,
        token: string,
        code: string,
      ) => {
        const before = await snapshot();
        const res = await foreignRequest({ query, variables, token });
        expect(res.errors?.[0]?.extensions?.code).toBe(code);
        expect(res.data).toBeNull();
        expect(await snapshot()).toEqual(before);
      };

      it('examMarksSheet refuses a paper of another institute as not found', () =>
        foreignRefused(
          MARKS_SHEET,
          sheetOf(foreign.marksScheduleId),
          teacherToken,
          ErrorCode.EXAM_NOT_FOUND,
        ));

      it('examResults refuses an exam of another institute as not found', () =>
        foreignRefused(
          RESULTS,
          resultsOf(fx.sectionId, foreign.marksExamId),
          teacherToken,
          ErrorCode.EXAM_NOT_FOUND,
        ));

      it('examResults refuses a subject teacher a section of another institute like a section of no row', () =>
        foreignRefused(RESULTS, resultsOf(foreign.sectionId), teacherToken, ErrorCode.FORBIDDEN));

      it('examResults shows an exam coordinator nothing of a section of another institute', async () => {
        const { token } = await actor('exam_coordinator');

        const res = await foreignRequest({
          query: RESULTS,
          variables: resultsOf(foreign.sectionId),
          token,
        });

        expect(res.errors).toBeUndefined();
        expect(res.data).toEqual({ examResults: [] });
      });
    });
  });

  describe('a role without marks entry', () => {
    it('is refused', async () => {
      const accountant = await actor('accountant');

      await refused(ENTER_MARKS, marks(fx.marksScheduleId), accountant.token);
      await refused(ENTER_TOPICS, topics(fx.marksScheduleId, fx.topicId), accountant.token);
      await refused(ENTER_CO, coScholastic(), accountant.token);
      await refused(TASKS, {}, accountant.token);
    });
  });

  describe('the papers a person may enter marks for now (#659)', () => {
    type Task = { examScheduleId: string; enteredCount: number };
    const tasksOf = async (token: string) => {
      const res = await send(TASKS, {}, token);
      expect(res.errors).toBeUndefined();
      return res.data?.myMarksEntryTasks as Task[];
    };

    it('a subject teacher gets only the paper of their subject in their section, with its counts', async () => {
      await send(ENTER_MARKS, marks(fx.marksScheduleId), teacherToken);

      expect(await tasksOf(teacherToken)).toEqual([
        {
          examScheduleId: fx.marksScheduleId,
          examId: fx.marksExamId,
          sectionId: fx.sectionId,
          subjectId: fx.subjectId,
          component: 'THEORY',
          maxMarks: 100,
          studentCount: 1,
          enteredCount: 1,
        },
      ]);
    });

    it('a teacher with no period in an active timetable gets none', async () => {
      const idle = await actor('subject_teacher');

      expect(await tasksOf(idle.token)).toEqual([]);
    });

    it("an institute admin gets every open paper of the institute and none of another institute's", async () => {
      const admin = await actor('institute_admin');

      const ids = (await tasksOf(admin.token)).map((task) => task.examScheduleId);

      expect(ids.sort()).toEqual(
        [
          fx.marksScheduleId,
          otherSubjectScheduleId,
          otherSectionScheduleId,
          untaughtScheduleId,
        ].sort(),
      );
      expect(ids).not.toContain(foreign.marksScheduleId);
    });

    it('a class teacher enters and reads marks of a subject they teach, and no other subject', async () => {
      const entered = await send(ENTER_MARKS, marks(fx.marksScheduleId), classTeacherToken);
      expect(entered.errors).toBeUndefined();
      expect((await tasksOf(classTeacherToken)).map((task) => task.examScheduleId)).toEqual([
        fx.marksScheduleId,
      ]);
      await refused(ENTER_MARKS, marks(otherSubjectScheduleId), classTeacherToken);
      await refused(
        RESULTS,
        { examId: fx.marksExamId, sectionId: untaughtSectionId },
        classTeacherToken,
      );
    });

    it("examResults gives each subject's parts with their marks", async () => {
      await send(ENTER_MARKS, marks(fx.marksScheduleId), teacherToken);

      const res = await send(
        RESULT_PARTS,
        { examId: fx.marksExamId, sectionId: fx.sectionId },
        teacherToken,
      );

      expect(res.errors).toBeUndefined();
      const results = (res.data?.examResults ?? []) as {
        studentId: string;
        subjects: { subjectId: string; components: unknown[] }[];
      }[];
      expect(results.map((row) => row.studentId)).toEqual([fx.student.membershipId]);
      expect(
        results[0]?.subjects.find((row) => row.subjectId === fx.subjectId)?.components,
      ).toEqual([
        {
          component: 'THEORY',
          maxMarks: 100,
          obtainedMarks: 61,
          isAbsent: false,
          isExempted: false,
        },
      ]);
    });
  });

  describe('the sections whose marks a person may read (#661)', () => {
    /** A class teacher with no period, class teacher of `untaughtSectionId`. */
    let ownSectionsTeacherToken: string;
    /** A section of an earlier academic year of the institute. */
    let pastSectionId: string;

    const sectionIdsOf = async (token: string) => {
      const res = await send(SECTIONS, {}, token);
      expect(res.errors).toBeUndefined();
      assert(res.data);
      return (res.data.myMarksSections as { sectionId: string }[]).map((row) => row.sectionId);
    };

    beforeAll(async () => {
      const classTeacher = await actor('class_teacher');
      ownSectionsTeacherToken = classTeacher.token;
      pastSectionId = await asAdmin(app.db, async (tx) => {
        await tx
          .update(sections)
          .set({ classTeacherId: classTeacher.membershipId })
          .where(eq(sections.id, untaughtSectionId));
        const [year] = await tx
          .insert(academicYears)
          .values({
            tenantId: inst.tenantId,
            label: '2025-26',
            startDate: '2025-04-01',
            endDate: '2026-03-31',
            isActive: false,
            status: 'ARCHIVED',
            ...BY,
          })
          .returning({ id: academicYears.id });
        const [standard] = await tx
          .insert(standards)
          .values({
            tenantId: inst.tenantId,
            academicYearId: year.id,
            name: { en: 'Class 4' },
            numericOrder: 4,
            level: 'PRIMARY',
            ...BY,
          })
          .returning({ id: standards.id });
        const [section] = await tx
          .insert(sections)
          .values({
            tenantId: inst.tenantId,
            standardId: standard.id,
            academicYearId: year.id,
            name: { en: 'A' },
            displayLabel: 'Class 4-A',
            capacity: 40,
            ...BY,
          })
          .returning({ id: sections.id });
        return section.id;
      });
    });

    it('a subject teacher gets exactly the sections of their active timetable', async () => {
      const res = await send(SECTIONS, {}, teacherToken);

      expect(res.errors).toBeUndefined();
      expect(res.data?.myMarksSections).toEqual([
        {
          sectionId: fx.sectionId,
          academicYearId: fx.yearId,
          sectionLabel: 'Class 5-A',
          sectionName: { en: 'A' },
          standardName: { en: 'Class 5' },
        },
        {
          sectionId: fx.otherSectionId,
          academicYearId: fx.yearId,
          sectionLabel: 'Class 5-B',
          sectionName: { en: 'B' },
          standardName: { en: 'Class 5' },
        },
      ]);
    });

    it('a class teacher gets the sections they are class teacher of', async () => {
      expect(await sectionIdsOf(ownSectionsTeacherToken)).toEqual([untaughtSectionId]);
    });

    it('a teacher with no section gets none', async () => {
      const idle = await actor('subject_teacher');

      expect(await sectionIdsOf(idle.token)).toEqual([]);
    });

    it("an institute admin gets every section of the current year, and no earlier year's or another institute's", async () => {
      const admin = await actor('institute_admin');

      const ids = await sectionIdsOf(admin.token);

      expect([...ids].sort()).toEqual([fx.sectionId, fx.otherSectionId, untaughtSectionId].sort());
      expect(ids).not.toContain(pastSectionId);
      expect(ids).not.toContain(foreign.sectionId);
    });

    it('a role without read_marks on Exam is refused', async () => {
      const accountant = await actor('accountant');

      await refused(SECTIONS, {}, accountant.token);
    });
  });

  it('enterTopicAssessments is refused while the exam is not in marks entry', async () => {
    const admin = await actor('exam_coordinator');

    await refused(
      ENTER_TOPICS,
      {
        input: {
          assessments: [
            {
              examScheduleId: fx.spareScheduleId,
              studentId: fx.otherStudent.membershipId,
              subjectTopicId: fx.topicId,
              competencyLevel: 'ADVANCED',
            },
          ],
        },
      },
      admin.token,
      ErrorCode.EXAM_NOT_IN_MARKS_ENTRY,
    );
  });

  // Last: these change the exams the tests above read.
  describe.each([
    'exam_coordinator',
    'principal',
    'vice_principal',
    'academic_coordinator',
    'institute_admin',
  ] as const)('%s', (role) => {
    it('enters marks, assessments and grades of any subject and section, and runs the exam', async () => {
      const { token } = await actor(role);
      const run = async (query: string, variables: Record<string, unknown>) =>
        expect((await send(query, variables, token)).errors).toBeUndefined();

      await run(
        ENTER_MARKS,
        marks(fx.marksScheduleId, otherSubjectScheduleId, otherSectionScheduleId),
      );
      await run(ENTER_TOPICS, topics(otherSubjectScheduleId, otherSubjectTopicId));
      await run(ENTER_CO, coScholastic());

      const created = await send(
        'mutation ($input: CreateExamInput!) { createExam(input: $input) { id } }',
        {
          input: { academicYearId: fx.yearId, name: { en: `Exam of ${role}` }, type: 'UNIT_TEST' },
        },
        token,
      );
      expect(created.errors).toBeUndefined();
      assert(created.data);
      const { id } = created.data.createExam as { id: string };
      const paper = await send(
        'mutation ($input: CreateExamScheduleInput!) { addExamSchedule(input: $input) { id } }',
        {
          input: {
            examId: id,
            sectionId: fx.sectionId,
            subjectId: fx.subjectId,
            component: 'THEORY',
            examDate: '2026-12-12',
            maxMarks: 50,
          },
        },
        token,
      );
      expect(paper.errors).toBeUndefined();
      for (const step of [
        'scheduleExam',
        'openExamMarksEntry',
        'lockExam',
        'publishExamResults',
        'archiveExam',
      ]) {
        await run(byId(step), { id });
      }
    });
  });
});
