import { type AbilityRule, sectionSubjectKey } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { describe, expect, it, vi } from 'vitest';
import { Datesheet } from '../page';

const { instituteExaminations: ex } = testIds;

const OWN = { id: 'p-own', sectionId: 'sec-a', subjectId: 'sub-hindi' };
const OTHER_SUBJECT = { id: 'p-subject', sectionId: 'sec-a', subjectId: 'sub-maths' };
const OTHER_SECTION = { id: 'p-section', sectionId: 'sec-b', subjectId: 'sub-hindi' };

vi.mock('../../use-examinations', () => ({
  ASSESSMENT_COMPONENTS: ['THEORY', 'PRACTICAL'],
  useExamDatesheet: () => ({ loading: false }),
  useRemoveExamSchedule: () => ({ removeSchedule: vi.fn() }),
  useAllSubjects: () => ({ subjects: [], loading: false }),
}));

vi.mock('../../../people/staff/use-staff', () => ({
  useStaff: () => ({ staff: [] }),
}));

function paper(of: typeof OWN) {
  return {
    ...of,
    examId: 'exam-1',
    component: 'THEORY' as const,
    examDate: '2026-04-20',
    startTime: null,
    endTime: null,
    maxMarks: 100,
    passMarks: null,
    room: null,
    invigilatorId: null,
  };
}

function renderDatesheet(
  abilityRules: AbilityRule[],
  examStatus: 'MARKS_ENTRY' | 'LOCKED' = 'MARKS_ENTRY',
) {
  return renderWithProviders(
    <Datesheet
      examId="exam-1"
      examStatus={examStatus}
      academicYearId="ay-1"
      startDate="2026-04-20"
      endDate="2026-04-20"
      schedules={[OWN, OTHER_SUBJECT, OTHER_SECTION].map(paper)}
      designerOpen={false}
      setDesignerOpen={vi.fn()}
    />,
    { abilityRules },
  );
}

const SUBJECT_TEACHER: AbilityRule[] = [
  { action: 'read', subject: 'Exam' },
  {
    action: 'enter_marks',
    subject: 'Exam',
    conditions: { sectionSubject: { $in: [sectionSubjectKey(OWN.sectionId, OWN.subjectId)] } },
  },
];

describe('Datesheet marks entry (ROV-339)', () => {
  it('offers a subject teacher marks entry on their own papers only, and no changes', () => {
    renderDatesheet(SUBJECT_TEACHER);

    expect(screen.getByTestId(ex.enterMarksLink(OWN.id))).toBeInTheDocument();
    for (const { id } of [OTHER_SUBJECT, OTHER_SECTION]) {
      expect(screen.getByTestId(ex.scheduleRow(id))).toBeInTheDocument();
      expect(screen.queryByTestId(ex.enterMarksLink(id))).not.toBeInTheDocument();
    }
    for (const { id } of [OWN, OTHER_SUBJECT, OTHER_SECTION]) {
      expect(screen.queryByTestId(ex.scheduleEditBtn(id))).not.toBeInTheDocument();
      expect(screen.queryByTestId(ex.scheduleDeleteBtn(id))).not.toBeInTheDocument();
    }
    expect(screen.queryByTestId(ex.addScheduleBtn)).not.toBeInTheDocument();
  });

  it('offers it to no one while the exam is not in marks entry', () => {
    renderDatesheet(SUBJECT_TEACHER, 'LOCKED');

    expect(screen.queryByTestId(ex.enterMarksLink(OWN.id))).not.toBeInTheDocument();
  });

  it('offers a role that runs exams marks entry and changes on every paper', () => {
    renderDatesheet([{ action: 'manage', subject: 'Exam' }]);

    for (const { id } of [OWN, OTHER_SUBJECT, OTHER_SECTION]) {
      expect(screen.getByTestId(ex.enterMarksLink(id))).toBeInTheDocument();
      expect(screen.getByTestId(ex.scheduleEditBtn(id))).toBeInTheDocument();
    }
  });
});
