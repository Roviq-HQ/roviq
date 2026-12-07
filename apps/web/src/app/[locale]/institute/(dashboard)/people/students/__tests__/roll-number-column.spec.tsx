/**
 * ROV-406 — the roll number column and the Give roll numbers action of the students list.
 */
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { AcademicStatus, Gender, SocialCategory } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/students.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

const { instituteStudents: ids } = testIds;

const { filterState, nuqsCache } = vi.hoisted(() => ({
  filterState: { standardId: 'std-5' as string | null, sectionId: 'sec-5a' as string | null },
  nuqsCache: { tuples: new WeakMap<object, [Record<string, unknown>, () => void]>() },
}));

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

// Same tuple per parsers object within a test, so effects depending on the setter do not loop;
// emptied before each test so each one reads its own filters.
vi.mock('nuqs', () => {
  return {
    useQueryStates: (parsers: Record<string, unknown>) => {
      let entry = nuqsCache.tuples.get(parsers);
      if (!entry) {
        const defaults: Record<string, unknown> = {};
        for (const key of Object.keys(parsers)) {
          defaults[key] =
            key === 'size'
              ? 25
              : key === 'standardId'
                ? filterState.standardId
                : key === 'sectionId'
                  ? filterState.sectionId
                  : null;
        }
        entry = [defaults, vi.fn()];
        nuqsCache.tuples.set(parsers, entry);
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

const student = (id: string, rollNumber: string | null) => ({
  id,
  admissionNumber: `ADM-${id}`,
  firstName: { en: `Student ${id}` },
  lastName: null,
  gender: Gender.FEMALE,
  socialCategory: SocialCategory.GENERAL,
  academicStatus: AcademicStatus.ENROLLED,
  isRteAdmitted: false,
  currentStudentAcademicId: `sa-${id}`,
  currentStandardId: 'std-5',
  currentSectionId: 'sec-5a',
  currentStandardName: { en: 'Class 5' },
  currentSectionName: { en: 'A' },
  rollNumber,
  primaryGuardianFirstName: null,
  primaryGuardianLastName: null,
  admissionDate: '2025-04-01',
  createdAt: '2025-04-01T00:00:00Z',
  updatedAt: '2025-04-01T00:00:00Z',
  version: 1,
  promotionStatus: null,
});

vi.mock('../use-students', () => ({
  useStudents: () => ({
    students: [student('s1', '2'), student('s2', null)],
    totalCount: 2,
    hasNextPage: false,
    loading: false,
    refetch: vi.fn(),
  }),
  useStudentsInTenantUpdated: vi.fn(),
  useAcademicYearsForStudents: () => ({
    data: { academicYears: [{ id: 'year-2026', label: '2026-27', isActive: true }] },
  }),
  useStandardsForYear: () => ({ data: { standards: [{ id: 'std-5', name: { en: 'Class 5' } }] } }),
  useSectionsForStandard: () => ({
    data: {
      sections: [{ id: 'sec-5a', name: { en: 'A' }, displayLabel: '5-A', currentStrength: 2 }],
    },
  }),
  useStudentsExport: () => [vi.fn(async () => ({ data: undefined })), { loading: false }],
  useUpdateStudentSection: () => [vi.fn(), { loading: false }],
  useSetPromotionDecisions: () => [vi.fn(), { loading: false }],
  useEnrollStudent: () => [vi.fn(), { loading: false }],
}));

// The dialog has its own spec; here it only has to open for the chosen section.
vi.mock('../give-roll-numbers-dialog', () => ({
  GiveRollNumbersDialog: (props: {
    open: boolean;
    sectionId: string;
    academicYearId: string;
    sectionLabel: string;
  }) =>
    props.open ? (
      <div role="dialog">{`${props.sectionId} ${props.academicYearId} ${props.sectionLabel}`}</div>
    ) : null,
}));

vi.mock('@web/app/[locale]/institute/(dashboard)/academics/use-academics', () => ({
  useStandards: () => ({ standards: [] }),
  useSections: () => ({ sections: [] }),
}));

import StudentsPage from '../page';

function renderPage(abilityRules?: RawRuleOf<AppAbility>[]) {
  return renderWithProviders(<StudentsPage />, {
    messages: { students: messagesEn },
    abilityRules,
  });
}

describe('StudentsPage — roll numbers', () => {
  beforeEach(() => {
    filterState.standardId = 'std-5';
    filterState.sectionId = 'sec-5a';
    nuqsCache.tuples = new WeakMap();
  });

  it('shows each student’s roll number once a class and section are chosen', () => {
    renderPage();

    expect(screen.getAllByTestId(ids.sortRollNumberBtn).length).toBeGreaterThan(0);
    expect(screen.getAllByTestId(ids.rollNumberCell('s1'))[0]).toHaveTextContent('2');
    expect(screen.getAllByTestId(ids.rollNumberCell('s2'))[0]).toHaveTextContent('—');
  });

  it('opens Give roll numbers for the chosen section and year', async () => {
    renderPage([{ action: ['read', 'update'], subject: 'Student' }]);

    await userEvent.click(screen.getByTestId(ids.giveRollNumbersBtn));

    expect(await screen.findByRole('dialog')).toHaveTextContent('sec-5a year-2026 Class 5 · 5-A');
  });

  it('hides Give roll numbers from a user who cannot update students', () => {
    renderPage([{ action: 'read', subject: 'Student' }]);

    expect(screen.getAllByTestId(ids.rollNumberCell('s1')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId(ids.giveRollNumbersBtn)).toBeNull();
  });

  it('shows neither the column nor the action before a section is chosen', () => {
    filterState.sectionId = null;
    renderPage();

    expect(screen.queryByTestId(ids.sortRollNumberBtn)).toBeNull();
    expect(screen.queryByTestId(ids.rollNumberCell('s1'))).toBeNull();
    expect(screen.queryByTestId(ids.giveRollNumbersBtn)).toBeNull();
  });
});
