/**
 * ROV-339: a subject teacher enters marks and topic assessments only for the (section, subject)
 * pairs of their active timetable, and does not run exams; the roles that run exams keep both.
 */
import assert from 'node:assert';
import {
  type AbilityRule,
  DEFAULT_ROLE_ABILITIES,
  type DefaultRole,
  ErrorCode,
} from '@roviq/common-types';
import {
  examMarks,
  examSchedules,
  examTopicAssessments,
  memberships,
  roles,
  SYSTEM_USER_ID,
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
import { AppModule } from '../../../app/app.module';
import {
  asAdmin,
  type ExamFixture,
  examSnapshot,
  setUpExamFixture,
} from './examination-foreign-id.fixture';

const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };

const ENTER_MARKS = 'mutation ($input: EnterMarksInput!) { enterExamMarks(input: $input) }';
const ENTER_TOPICS =
  'mutation ($input: EnterTopicAssessmentsInput!) { enterTopicAssessments(input: $input) }';
const ENTER_CO =
  'mutation ($input: EnterCoScholasticInput!) { enterCoScholasticAssessments(input: $input) }';
const byId = (operation: string) => `mutation ($id: ID!) { ${operation}(id: $id) { id } }`;

describe('marks entry by subject and section (ROV-339)', () => {
  let app: IntegrationAppResult;
  let inst: TestInstitute;
  let other: TestInstitute;
  let fx: ExamFixture;
  let foreign: ExamFixture;
  let teacherToken: string;
  /** Papers of the exam in MARKS_ENTRY, beside `fx.marksScheduleId` (section, subject). */
  let otherSubjectScheduleId: string;
  let otherSectionScheduleId: string;
  let otherSubjectTopicId: string;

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
      return subject.id;
    });

    await addTimetable('Running', 'ACTIVE', [
      { teacherId: teacher.membershipId, sectionId: fx.sectionId, subjectId: fx.subjectId },
      // A period without a subject gives no subject of that section.
      { teacherId: teacher.membershipId, sectionId: fx.otherSectionId, subjectId: null },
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

  describe('a role without marks entry', () => {
    it('is refused', async () => {
      const classTeacher = await actor('class_teacher');

      await refused(ENTER_MARKS, marks(fx.marksScheduleId), classTeacher.token);
      await refused(ENTER_TOPICS, topics(fx.marksScheduleId, fx.topicId), classTeacher.token);
      await refused(ENTER_CO, coScholastic(), classTeacher.token);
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
