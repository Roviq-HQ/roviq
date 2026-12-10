/** The report cards page when Generate is refused (#665). */
import '@testing-library/jest-dom/vitest';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../messages/en/examinations.json';
import messagesHi from '../../../../../../../messages/hi/examinations.json';
import type { Exam, ReportCard } from '../use-examinations';

const { instituteExaminations: ex } = testIds;

const CARD: ReportCard = {
  id: 'card-1',
  academicYearId: 'year-1',
  examTermId: 'term-1',
  name: { en: 'Term 1 card' },
  gradingSchemeId: null,
  includeAttendance: false,
  includeCoScholastic: false,
  includeTopicWise: false,
  status: 'DRAFT',
};

function exam(id: string, en: string, hi: string, status: Exam['status']): Exam {
  return {
    id,
    academicYearId: 'year-1',
    examTermId: 'term-1',
    name: { en, hi },
    type: 'UNIT_TEST',
    gradingSchemeId: null,
    status,
    startDate: null,
    endDate: null,
    weightInTerm: 50,
    description: null,
  };
}

const EXAMS = [
  exam('exam-1', 'Unit Test 1', 'यूनिट टेस्ट 1', 'MARKS_ENTRY'),
  exam('exam-2', 'Unit Test 2', 'यूनिट टेस्ट 2', 'LOCKED'),
  exam('exam-3', 'Half Yearly', 'हाफ़ ईयरली', 'SCHEDULED'),
];

const hooks = vi.hoisted(() => ({ generate: vi.fn(), useExams: vi.fn() }));

vi.mock('../use-examinations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../use-examinations')>()),
  useReportCards: () => ({ reportCards: [CARD], loading: false }),
  useGenerateReportCards: () => ({ generate: hooks.generate, loading: false }),
  usePublishReportCards: () => ({ publish: vi.fn(), loading: false }),
  useReportCardInstances: () => ({ instances: [], refetch: vi.fn() }),
  useReportCardPdf: () => [vi.fn()],
  useExams: hooks.useExams,
}));

vi.mock('@web/components/pickers/academic-year-picker', () => ({
  AcademicYearSelector: () => null,
  useSelectedAcademicYear: () => ({ yearId: 'year-1', loading: false }),
}));

vi.mock('@web/components/pickers/standard-section-select', () => ({
  StandardSectionSelect: ({ onSectionChange }: { onSectionChange: (id: string) => void }) => (
    <button type="button" onClick={() => onSectionChange('section-1')}>
      pick section
    </button>
  ),
}));

// The shared setup renders `Link` as null; the exam links' hrefs are asserted here.
vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({
    Link: ({ href, children, ...rest }: React.ComponentProps<'a'>) => (
      <a href={href} {...rest}>
        {children}
      </a>
    ),
    redirect: vi.fn(),
    usePathname: vi.fn(() => '/'),
    useRouter: vi.fn(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() })),
    getPathname: vi.fn(() => '/'),
  }),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ReportCardsPage from '../report-cards/page';

const refusal = (code: string, extra: Record<string, string> = {}) =>
  new CombinedGraphQLErrors({
    errors: [{ message: 'raw server text', extensions: { code, ...extra } }],
  });

async function pressGenerate(locale: 'en' | 'hi' = 'en') {
  renderWithProviders(<ReportCardsPage />, { locale });
  await userEvent.click(screen.getByTestId(ex.reportCardRow(CARD.id)));
  await userEvent.click(screen.getByRole('button', { name: 'pick section' }));
  await userEvent.click(screen.getByTestId(ex.reportCardGenerateBtn(CARD.id)));
  return screen.findByTestId(ex.reportCardGenerateError(CARD.id));
}

describe('report cards page: Generate refused', () => {
  beforeEach(() => {
    hooks.useExams.mockReturnValue({ exams: EXAMS });
  });

  it('should name and link the open exams in English, inside the panel and without a toast', async () => {
    hooks.generate.mockRejectedValue(
      refusal('REPORT_CARD_MARKS_ENTRY_OPEN', { examIds: 'exam-1,exam-3' }),
    );

    const alert = await pressGenerate();

    expect(hooks.generate).toHaveBeenCalledWith('card-1', 'section-1');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(
      within(alert).getByText(
        'Report cards not generated: marks entry is not finished for 2 exams of this term',
      ),
    ).toBeInTheDocument();
    expect(
      within(alert).getByText(messagesEn.reportCards.marksEntryOpenDescription),
    ).toBeInTheDocument();
    expect(within(alert).getByTestId(ex.reportCardOpenExamLink('exam-1'))).toHaveAttribute(
      'href',
      '/examinations/exam-1',
    );
    expect(within(alert).getByTestId(ex.reportCardOpenExamLink('exam-1'))).toHaveTextContent(
      'Unit Test 1',
    );
    expect(within(alert).getByTestId(ex.reportCardOpenExamLink('exam-3'))).toHaveTextContent(
      'Half Yearly',
    );
    expect(within(alert).queryByTestId(ex.reportCardOpenExamLink('exam-2'))).toBeNull();
    expect(hooks.useExams).toHaveBeenCalledWith('year-1', { examTermId: 'term-1', perPage: 100 });
    expect(within(alert).queryByText('raw server text')).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('should show the refusal in Hindi', async () => {
    hooks.generate.mockRejectedValue(
      refusal('REPORT_CARD_MARKS_ENTRY_OPEN', { examIds: 'exam-1' }),
    );

    const alert = await pressGenerate('hi');

    expect(
      within(alert).getByText('रिपोर्ट कार्ड नहीं बने: इस टर्म की 1 परीक्षा की अंक एंट्री अभी पूरी नहीं हुई'),
    ).toBeInTheDocument();
    expect(
      within(alert).getByText(messagesHi.reportCards.marksEntryOpenDescription),
    ).toBeInTheDocument();
    expect(within(alert).getByTestId(ex.reportCardOpenExamLink('exam-1'))).toHaveTextContent(
      'यूनिट टेस्ट 1',
    );
  });

  it('should show the copy without exam links when the server names none', async () => {
    hooks.generate.mockRejectedValue(refusal('REPORT_CARD_MARKS_ENTRY_OPEN'));

    const alert = await pressGenerate();

    expect(
      within(alert).getByText(messagesEn.reportCards.marksEntryOpenDescription),
    ).toBeInTheDocument();
    expect(within(alert).queryByRole('link')).toBeNull();
    expect(hooks.useExams).not.toHaveBeenCalled();
  });

  it('should keep another refusal in the panel with its translated copy', async () => {
    hooks.generate.mockRejectedValue(refusal('REPORT_CARD_GENERATION_FAILED'));

    const alert = await pressGenerate();

    expect(within(alert).getByText(messagesEn.reportCards.generateFailedTitle)).toBeInTheDocument();
    expect(
      within(alert).getByText(messagesEn.errors.REPORT_CARD_GENERATION_FAILED),
    ).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('should clear the refusal and report success once generation goes through', async () => {
    hooks.generate
      .mockRejectedValueOnce(refusal('REPORT_CARD_MARKS_ENTRY_OPEN', { examIds: 'exam-1' }))
      .mockResolvedValueOnce({ data: { generateReportCards: 3 } });

    await pressGenerate();
    await userEvent.click(screen.getByTestId(ex.reportCardGenerateBtn(CARD.id)));

    expect(toast.success).toHaveBeenCalledWith('Report cards generated: 3');
    expect(screen.queryByTestId(ex.reportCardGenerateError(CARD.id))).toBeNull();
  });
});
