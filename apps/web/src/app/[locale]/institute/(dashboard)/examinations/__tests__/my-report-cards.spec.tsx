/** ROV-342: a student's, or a guardian's children's, published report cards. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import examinationsEn from '../../../../../../../messages/en/examinations.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

const myReportCards = vi.hoisted(() => vi.fn());
const fetchPdf = vi.hoisted(() => vi.fn());
vi.mock('../use-examinations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../use-examinations')>()),
  useMyReportCards: () => myReportCards(),
  useReportCardPdf: () => [fetchPdf],
}));
vi.mock('../download-pdf', () => ({ downloadBase64Pdf: vi.fn() }));

import { downloadBase64Pdf } from '../download-pdf';
import MyReportCardsPage from '../report-cards/my/page';

const card = (id: string, studentProfileId: string, name: string, termName: string) => ({
  id,
  reportCardId: `report-${termName}`,
  studentProfileId,
  sectionId: null,
  status: 'PUBLISHED',
  percentage: 81,
  gpa: null,
  grade: 'A2',
  rank: null,
  attendancePercent: null,
  resultStatus: 'PASS',
  classTeacherRemark: null,
  principalRemark: null,
  payload: { termName, student: { name, rollNumber: null }, subjects: [], coScholastic: [] },
});
const OF_ZOYA = card('card-1', 'student-1', 'Zoya Khan', 'Term 2');
const OF_AMAN = card('card-2', 'student-2', 'Aman Khan', 'Term 2');
const OF_ZOYA_BEFORE = card('card-3', 'student-1', 'Zoya Khan', 'Term 1');

const loaded = (instances: unknown[]) => ({ instances, loading: false, refetch: vi.fn() });
const renderPage = () =>
  renderWithProviders(<MyReportCardsPage />, {
    abilityRules: [{ action: 'read', subject: 'ReportCard', conditions: { status: 'PUBLISHED' } }],
  });

describe('MyReportCardsPage (ROV-342)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('groups the cards by child, children by name, each child newest first', () => {
    myReportCards.mockReturnValue(loaded([OF_ZOYA, OF_AMAN, OF_ZOYA_BEFORE]));
    renderPage();

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Aman Khan',
      'Zoya Khan',
    ]);
    const zoya = within(screen.getByTestId('my-report-cards-child-student-1'));
    expect(zoya.getAllByTestId(/^my-report-card-row-/).map((row) => row.dataset.testid)).toEqual([
      'my-report-card-row-card-1',
      'my-report-card-row-card-3',
    ]);
    expect(zoya.queryByTestId('my-report-card-row-card-2')).not.toBeInTheDocument();
  });

  it('shows one child without a group heading', () => {
    myReportCards.mockReturnValue(loaded([OF_ZOYA, OF_ZOYA_BEFORE]));
    renderPage();

    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^my-report-card-row-/)).toHaveLength(2);
  });

  it('keeps two children of the same name apart', () => {
    myReportCards.mockReturnValue(
      loaded([OF_ZOYA, card('card-4', 'student-9', 'Zoya Khan', 'Term 2')]),
    );
    renderPage();

    expect(screen.getAllByRole('heading', { level: 2, name: 'Zoya Khan' })).toHaveLength(2);
  });

  it('downloads the card of the child it belongs to', async () => {
    myReportCards.mockReturnValue(loaded([OF_ZOYA, OF_AMAN]));
    fetchPdf.mockResolvedValue({ data: { reportCardPdf: 'JVBERg==' } });
    renderPage();

    await userEvent.click(screen.getByTestId('my-report-card-download-card-2-btn'));

    expect(fetchPdf).toHaveBeenCalledWith({ variables: { instanceId: 'card-2' } });
    expect(downloadBase64Pdf).toHaveBeenCalledWith('JVBERg==', 'report-card-Aman Khan.pdf');
  });

  it('says that no report card has been published yet', () => {
    myReportCards.mockReturnValue(loaded([]));
    renderPage();

    expect(screen.getByTestId('my-report-cards-empty')).toHaveTextContent(
      examinationsEn.emptyStates.noMyReportCardsTitle,
    );
  });

  it('does not say "none published" when the cards could not be loaded', async () => {
    const failed = { ...loaded([]), error: new Error('offline') };
    myReportCards.mockReturnValue(failed);
    renderPage();

    expect(screen.queryByTestId('my-report-cards-empty')).not.toBeInTheDocument();
    expect(screen.getByTestId('my-report-cards-error')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('my-report-cards-retry-btn'));
    expect(failed.refetch).toHaveBeenCalledTimes(1);
  });
});
