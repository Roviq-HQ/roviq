/**
 * ROV-167 — Component tests for the students list page.
 *
 * Mocks the use-students.ts hook module so this spec stays focused on the
 * page's own rendering + CASL gate + bulk-action-bar behavior. Real Apollo
 * wiring is covered by integration + e2e specs.
 */

import { CombinedGraphQLErrors } from '@apollo/client/errors';
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { AcademicStatus, Gender, PromotionStatus, SocialCategory } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import errorsEn from '../../../../../../../../messages/en/error.json';
import messagesEn from '../../../../../../../../messages/en/students.json';
import { parseCsv } from '../../../../../../../__test-utils__/parse-csv';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

// ── next/navigation mocks ─────────────────────────────────
// next-intl 4.x eagerly calls `getRedirectFn(redirect)` at module init
// during `createNavigation()`, so the mock must expose `redirect`,
// `permanentRedirect`, `notFound`, and `RedirectType` even if unused.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/people/students',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));

// ── nuqs mock — static defaults, no URL persistence ──────
// Cache by parsers reference so each render returns the SAME tuple. Without
// this, `setFilters` is a fresh vi.fn() each call → useEffect deps that
// include setFilters re-fire forever (resetPagination → new array → loop)
// and OOM the worker.
vi.mock('nuqs', () => {
  const cache = new WeakMap<object, [Record<string, unknown>, ReturnType<typeof vi.fn>]>();
  return {
    useQueryStates: (parsers: Record<string, unknown>) => {
      let entry = cache.get(parsers);
      if (!entry) {
        const defaults: Record<string, unknown> = {};
        for (const key of Object.keys(parsers)) {
          defaults[key] = key === 'size' ? 25 : null;
        }
        entry = [defaults, vi.fn()];
        cache.set(parsers, entry);
      }
      return entry;
    },
    parseAsString: { withDefault: () => ({}) },
    parseAsInteger: { withDefault: () => ({}) },
    parseAsBoolean: { withDefault: () => ({}) },
    parseAsArrayOf: () => ({ withDefault: () => ({}) }),
    parseAsStringEnum: () => ({ withDefault: () => ({}) }),
  };
});

const { updateSectionMock, toastError, runExportQuery, downloadCsv } = vi.hoisted(() => ({
  updateSectionMock: vi.fn(),
  toastError: vi.fn(),
  runExportQuery: vi.fn(),
  downloadCsv: vi.fn(),
}));
vi.mock('@web/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@web/lib/csv')>()),
  downloadCsv,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: toastError } }));

// ── use-students hook mock ────────────────────────────────
const mockStudent = {
  id: 'stu-1',
  admissionNumber: 'ADM-001',
  firstName: { en: 'Rajesh' },
  lastName: { en: 'Kumar' },
  gender: Gender.MALE,
  socialCategory: SocialCategory.GENERAL,
  academicStatus: AcademicStatus.ENROLLED,
  isRteAdmitted: false,
  currentStudentAcademicId: 'sa-1',
  currentStandardId: 'std-1',
  currentSectionId: 'sec-1',
  currentStandardName: { en: 'Class 5' },
  currentSectionName: { en: 'A' },
  primaryGuardianFirstName: { en: 'Suresh' },
  primaryGuardianLastName: { en: 'Kumar' },
  admissionDate: '2025-04-01',
  createdAt: '2025-04-01T00:00:00Z',
  updatedAt: '2025-04-01T00:00:00Z',
  version: 1,
  promotionStatus: null,
};

const detainedStudent = {
  ...mockStudent,
  id: 'stu-2',
  admissionNumber: 'ADM-002',
  firstName: { en: 'Meera' },
  currentStudentAcademicId: 'sa-2',
  promotionStatus: PromotionStatus.DETAINED,
};

vi.mock('../use-students', () => ({
  useStudents: () => ({
    students: [mockStudent, detainedStudent],
    totalCount: 1,
    hasNextPage: false,
    loading: false,
    refetch: vi.fn(),
  }),
  useStudentsInTenantUpdated: vi.fn(),
  useAcademicYearsForStudents: () => ({ data: { academicYears: [] } }),
  useStandardsForYear: () => ({ data: { standards: [] } }),
  useSectionsForStandard: () => ({
    data: {
      sections: [{ id: 'sec-2', name: { en: 'B' }, displayLabel: '5-B', currentStrength: 45 }],
    },
  }),
  useStudentsExport: () => [runExportQuery, { loading: false }],
  useUpdateStudentAcademic: () => [vi.fn(), { loading: false }],
  useUpdateStudentSection: () => [updateSectionMock, { loading: false }],
  useSetPromotionDecisions: () => [vi.fn(), { loading: false }],
}));

// Import AFTER mocks so they apply.
import StudentsPage from '../page';

function renderPage(abilityRules?: RawRuleOf<AppAbility>[]) {
  return renderWithProviders(<StudentsPage />, {
    messages: { students: messagesEn },
    abilityRules,
  });
}

describe('StudentsPage (component)', () => {
  it('renders the page title and description', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: /students/i, level: 1 })).toBeInTheDocument();
  });

  it('renders column headers for the students table', () => {
    renderPage();
    // Column headers come from t('columns.*')
    expect(screen.getAllByText(/admission no/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/name/i).length).toBeGreaterThan(0);
  });

  it('shows the admission date as a calendar date, not as time elapsed', () => {
    renderPage();
    expect(screen.getAllByText('01/04/2025').length).toBeGreaterThan(0);
    expect(screen.queryByText(/ ago$/)).not.toBeInTheDocument();
  });

  it('shows access denied when the ability does not include Student:read', () => {
    renderPage([{ action: 'read', subject: 'Institute' }]);
    expect(screen.getByText(messagesEn.accessDenied)).toBeInTheDocument();
  });

  it('offers Import students to a user who can create students', () => {
    renderPage([{ action: ['read', 'create'], subject: 'Student' }]);
    expect(screen.getByRole('button', { name: messagesEn.importStudents })).toBeInTheDocument();
  });

  it('hides Import students from a user who can only read students', () => {
    renderPage([{ action: 'read', subject: 'Student' }]);
    expect(screen.getByRole('heading', { name: /students/i, level: 1 })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: messagesEn.importStudents }),
    ).not.toBeInTheDocument();
  });

  it('reveals the bulk action bar when a row checkbox is clicked', async () => {
    renderPage();
    const checkboxes = screen.getAllByRole('checkbox');
    // First checkbox is the header "select all"; skip to a row checkbox.
    const rowCheckbox = checkboxes[1] ?? checkboxes[0];
    await userEvent.click(rowCheckbox);
    // The bulk bar only mounts when selectedIds.size > 0 — look for any
    // bulk-namespaced translation string.
    const bulkStrings = messagesEn.bulk as Record<string, string>;
    const clearText = bulkStrings.clearSelection;
    expect(await screen.findByText(clearText)).toBeInTheDocument();
  });

  it('shows the recorded year-end result as a badge only when one is recorded', () => {
    renderPage();

    expect(
      screen.getAllByTestId(testIds.instituteStudents.promotionBadge('stu-2'))[0],
    ).toHaveTextContent(messagesEn.yearEnd.badge.DETAINED);
    expect(screen.queryByTestId(testIds.instituteStudents.promotionBadge('stu-1'))).toBeNull();
  });

  it('offers Year-end result in the bulk bar to a user who can update students', async () => {
    renderPage([{ action: ['read', 'update'], subject: 'Student' }]);

    await userEvent.click(screen.getAllByRole('checkbox', { name: messagesEn.bulk.selectRow })[0]);

    expect(await screen.findByTestId(testIds.instituteStudents.bulkYearEndBtn)).toHaveTextContent(
      messagesEn.yearEnd.button,
    );
  });

  it('hides Year-end result from a user who cannot update students', async () => {
    renderPage([{ action: 'read', subject: 'Student' }]);

    await userEvent.click(screen.getAllByRole('checkbox', { name: messagesEn.bulk.selectRow })[0]);

    expect(await screen.findByText(messagesEn.bulk.clearSelection)).toBeInTheDocument();
    expect(screen.queryByTestId(testIds.instituteStudents.bulkYearEndBtn)).toBeNull();
  });

  it('says why each bulk section change was refused, by its code (ROV-352)', async () => {
    updateSectionMock.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [
          { message: 'raw server text', extensions: { code: 'SECTION_EXEMPTIONS_NOT_ALLOWED' } },
        ],
      }),
    );
    renderPage([{ action: ['read', 'update'], subject: 'Student' }]);
    await userEvent.click(screen.getAllByRole('checkbox', { name: messagesEn.bulk.selectRow })[0]);
    await userEvent.click(
      await screen.findByRole('button', { name: messagesEn.bulk.changeSection }),
    );

    expect(screen.getByLabelText(messagesEn.bulk.overrideReason)).toHaveAttribute(
      'maxLength',
      '500',
    );
    await userEvent.click(screen.getByRole('combobox', { name: messagesEn.bulk.targetSection }));
    await userEvent.click(await screen.findByRole('option', { name: /5-B/ }));
    await userEvent.click(screen.getByRole('button', { name: messagesEn.bulk.apply }));

    await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(toastError.mock.calls[0][1]).toEqual({
      description: errorsEn.SECTION_EXEMPTIONS_NOT_ALLOWED,
    });
  });
  it('exports status, gender, category and RTE in the words the list shows, not as codes', async () => {
    const rteStudent = {
      ...mockStudent,
      id: 'stu-3',
      admissionNumber: 'ADM-003',
      gender: Gender.FEMALE,
      socialCategory: SocialCategory.OBC,
      academicStatus: AcademicStatus.TRANSFERRED_OUT,
      isRteAdmitted: true,
    };
    runExportQuery.mockResolvedValue({
      data: {
        listStudents: { edges: [{ node: mockStudent }, { node: rteStudent }] },
      },
    });
    renderPage();

    await userEvent.click(screen.getByTestId(testIds.instituteStudents.exportBtn));

    await vi.waitFor(() => expect(downloadCsv).toHaveBeenCalledOnce());
    const [header, ...rows] = parseCsv(downloadCsv.mock.calls[0][1] as string);
    const at = (column: string) => header.indexOf(column);
    const columns = [
      messagesEn.columns.status,
      messagesEn.columns.gender,
      messagesEn.columns.category,
      messagesEn.columns.rte,
    ];
    expect(columns.map(at)).not.toContain(-1);
    expect(rows.map((row) => columns.map((column) => row[at(column)]))).toEqual([
      [
        messagesEn.academicStatuses.ENROLLED,
        messagesEn.genders.MALE,
        messagesEn.socialCategories.GENERAL,
        messagesEn.detail.profile.no,
      ],
      [
        messagesEn.academicStatuses.TRANSFERRED_OUT,
        messagesEn.genders.FEMALE,
        messagesEn.socialCategories.OBC,
        messagesEn.detail.profile.yes,
      ],
    ]);
  });
});
