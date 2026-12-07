/**
 * ROV-169 — Component tests for the staff list page.
 *
 * The `use-staff` hook module is mocked so this spec stays focused on the
 * page's rendering + CASL gate + column headers. Real Apollo wiring is
 * covered by integration + e2e specs.
 */
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messagesEn from '../../../../../../../../messages/en/staff.json';
import { parseCsv } from '../../../../../../../__test-utils__/parse-csv';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

// ── next/navigation mocks ─────────────────────────────────
// next-intl 4.x eagerly calls `getRedirectFn(redirect)` at module init
// during `createNavigation()` (see libs/frontend/i18n/src/lib/navigation.ts),
// so the mock must expose `redirect`, `permanentRedirect`, `notFound`, and
// `RedirectType` even if the test itself never triggers a navigation.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/people/staff',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));

// ── nuqs mock — static defaults, no URL persistence ──────
vi.mock('nuqs', () => ({
  useQueryStates: (parsers: Record<string, unknown>) => {
    const defaults: Record<string, unknown> = {};
    for (const key of Object.keys(parsers)) {
      defaults[key] = key === 'size' ? 25 : null;
    }
    return [defaults, vi.fn()];
  },
  parseAsString: { withDefault: () => ({}) },
  parseAsInteger: { withDefault: () => ({}) },
  parseAsBoolean: { withDefault: () => ({}) },
}));

const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock('@web/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@web/lib/csv')>()),
  downloadCsv,
}));

// ── use-staff hook mock ──────────────────────────────────
const listed = vi.hoisted((): { staff: StaffListNode[] } => ({ staff: [] }));
vi.mock('../use-staff', () => ({
  useStaff: () => ({
    staff: listed.staff,
    loading: false,
    refetch: vi.fn(),
  }),
  useStaffMember: () => ({ data: undefined, loading: false }),
  useUpdateStaffMember: () => [vi.fn(), { loading: false }],
  useStaffQualifications: () => ({ data: undefined, loading: false }),
  useCreateStaffQualification: () => [vi.fn(), { loading: false }],
  useUpdateStaffQualification: () => [vi.fn(), { loading: false }],
  useDeleteStaffQualification: () => [vi.fn(), { loading: false }],
}));

// Import AFTER mocks so they apply.
import StaffPage from '../page';
import type { StaffListNode } from '../use-staff';

const { instituteStaff, responsiveDataTable } = testIds;

function renderPage(abilityRules?: RawRuleOf<AppAbility>[]) {
  return renderWithProviders(<StaffPage />, {
    messages: { staff: messagesEn },
    abilityRules,
  });
}

describe('StaffPage (component)', () => {
  it('renders the page title and the Add Staff button', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: /^staff$/i, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add staff/i })).toBeInTheDocument();
  });

  it('shows access denied when ability does not include Staff:read', () => {
    renderPage([{ action: 'read', subject: 'Institute' }]);
    expect(screen.getByText(messagesEn.accessDenied)).toBeInTheDocument();
  });

  it('renders the empty-state description when there are no staff rows', () => {
    renderPage();
    // The noData description comes from t('empty.noDataDescription').
    const emptyStrings = messagesEn.empty as Record<string, string>;
    expect(screen.getByText(emptyStrings.noDataDescription)).toBeInTheDocument();
  });

  describe('cards on a phone (ROV-236)', () => {
    function makeStaff(overrides: Partial<StaffListNode> = {}): StaffListNode {
      return {
        id: 's1',
        userId: 'u1',
        membershipId: 'm1',
        firstName: { en: 'Asha' },
        lastName: { en: 'Rao' },
        gender: null,
        profileImage: null,
        employeeId: 'EMP-7',
        designation: 'Teacher',
        department: 'Science',
        dateOfBirth: null,
        dateOfJoining: null,
        dateOfLeaving: null,
        employmentType: 'REGULAR',
        isClassTeacher: false,
        role: { id: 'r1', name: { en: 'librarian' }, isDefault: true },
        socialCategory: null,
        specialization: null,
        signInStatus: 'SIGNED_IN',
        signInDetailsSentAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        version: 1,
        ...overrides,
      };
    }

    afterEach(() => {
      listed.staff = [];
      downloadCsv.mockClear();
    });

    it('shows the role of a staff member in words, not as its key', () => {
      listed.staff = [makeStaff()];
      renderPage();

      expect(screen.getAllByText('Librarian').length).toBeGreaterThan(0);
      expect(screen.queryByText('librarian')).not.toBeInTheDocument();
    });

    it('shows one card per staff member, opening their detail', () => {
      listed.staff = [makeStaff(), makeStaff({ id: 's2', firstName: { en: 'Ravi' } })];
      renderPage();

      const mobile = within(screen.getByTestId(responsiveDataTable.mobile));
      expect(mobile.getAllByRole('link')).toHaveLength(2);
      const card = within(screen.getByTestId(instituteStaff.staffCard('s1')));
      expect(card.getByRole('link', { name: 'Asha Rao' })).toHaveAttribute(
        'href',
        '/en/people/staff/s1',
      );
      expect(card.getByText('EMP-7')).toBeInTheDocument();
      expect(card.getByText('Teacher')).toBeInTheDocument();
      expect(card.getByText('Science')).toBeInTheDocument();
      expect(card.getByText(messagesEn.employmentTypes.REGULAR)).toBeInTheDocument();
    });

    it('says what is not set', () => {
      listed.staff = [makeStaff({ designation: null, department: null, employmentType: null })];
      renderPage();
      const card = within(screen.getByTestId(instituteStaff.staffCard('s1')));
      expect(card.getAllByText(messagesEn.columns.notSet)).toHaveLength(2);
    });

    it('selects from the cards, one by one and all at once', async () => {
      listed.staff = [makeStaff(), makeStaff({ id: 's2', firstName: { en: 'Ravi' } })];
      renderPage();

      await userEvent.click(screen.getByTestId(instituteStaff.cardSelect('s1')));
      expect(screen.getByTestId(instituteStaff.bulkBar)).toHaveTextContent('1');

      await userEvent.click(screen.getByTestId(instituteStaff.cardSelectAll));
      expect(screen.getByTestId(instituteStaff.cardSelect('s2'))).toBeChecked();
      expect(screen.getByTestId(instituteStaff.bulkBar)).toHaveTextContent('2');
    });

    it('exports employment type and class teacher in the words the list shows', async () => {
      listed.staff = [
        makeStaff(),
        makeStaff({ id: 's2', employmentType: 'PART_TIME', isClassTeacher: true }),
        makeStaff({ id: 's3', employmentType: null }),
      ];
      renderPage();

      await userEvent.click(
        screen.getAllByRole('button', { name: messagesEn.export.buttonAll })[0],
      );

      expect(downloadCsv).toHaveBeenCalledOnce();
      const [header, ...rows] = parseCsv(downloadCsv.mock.calls[0][1] as string);
      const columns = [messagesEn.columns.employmentType, messagesEn.columns.isClassTeacher];
      const at = (column: string) => header.indexOf(column);
      expect(columns.map(at)).not.toContain(-1);
      expect(rows.map((row) => columns.map((column) => row[at(column)]))).toEqual([
        [messagesEn.employmentTypes.REGULAR, messagesEn.classTeacher.no],
        [messagesEn.employmentTypes.PART_TIME, messagesEn.classTeacher.yes],
        ['', messagesEn.classTeacher.no],
      ]);
    });
  });
});
