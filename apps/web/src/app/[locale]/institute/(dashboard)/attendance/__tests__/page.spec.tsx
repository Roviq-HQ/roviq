import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import AttendancePage from '../page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ locale: 'en' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/attendance',
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
  RedirectType: { push: 'push', replace: 'replace' },
}));

vi.mock('nuqs', () => ({
  parseAsString: {
    withDefault: (defaultValue: string) => ({ __kind: 'string', defaultValue }),
  },
  parseAsInteger: {
    withDefault: (defaultValue: number) => ({ __kind: 'integer', defaultValue }),
  },
  useQueryState: (_key: string, parser?: { defaultValue?: unknown }) => [
    parser && 'defaultValue' in parser ? (parser.defaultValue as unknown) : null,
    vi.fn().mockResolvedValue(null),
  ],
}));

const academicYear = { id: 'ay-1', status: 'ACTIVE' as const };

vi.mock('../../academic-years/use-academic-years', () => ({
  useAcademicYears: () => ({ years: [academicYear], loading: false }),
}));

// The attendance page now calls `useAuth()` to gate actions on the current
// membership. Stub it so the page renders without needing an AuthProvider.
vi.mock('@roviq/auth', () => ({
  useAuth: () => ({
    user: { membershipId: 'mem-1', username: 'lecturer@example.com' },
  }),
}));

function sectionOption(id: string) {
  return {
    id,
    name: { en: id },
    displayLabel: `Class 5-${id}`,
    standardId: 'std-5',
    standardName: { en: 'Class 5' },
    classTeacherId: null,
  };
}

const hookState = {
  students: [] as Array<Record<string, unknown>>,
  sessions: [] as Array<Record<string, unknown>>,
  entries: [] as Array<Record<string, unknown>>,
  sessionCounts: [] as Array<{ status: string; count: number }>,
  sections: [sectionOption('A'), sectionOption('B')],
};
const sessionsForSection = vi.fn((_sectionId: string | null) => ({
  sessions: hookState.sessions,
  loading: false,
  refetch: vi.fn(),
}));

const { openSession, toastError } = vi.hoisted(() => ({
  openSession: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));

vi.mock('../use-attendance', () => ({
  useSessionsForSection: (sectionId: string | null) => sessionsForSection(sectionId),
  useSessionEntries: () => ({ entries: hookState.entries, loading: false, refetch: vi.fn() }),
  useSessionCounts: () => ({ counts: hookState.sessionCounts }),
  useDateSummary: () => ({ summary: null, loading: false }),
  useAttendanceSections: () => ({ sections: hookState.sections, loading: false }),
  useOpenSession: () => ({ openSession, loading: false }),
  useOverrideSession: () => ({ override: vi.fn(), loading: false }),
  useMarkAttendance: () => ({ mark: vi.fn(), loading: false }),
  useBulkMarkAttendance: () => ({ bulkMark: vi.fn(), loading: false }),
  useStudentsInSection: () => ({ students: hookState.students, loading: false }),
}));

describe('AttendancePage', () => {
  beforeEach(() => {
    hookState.sections = [sectionOption('A'), sectionOption('B')];
    sessionsForSection.mockClear();
  });

  it('renders the title and reports link when the user has read permission', () => {
    renderWithProviders(<AttendancePage />);
    expect(screen.getByTestId('attendance-title')).toBeInTheDocument();
    expect(screen.getByTestId('attendance-reports-link')).toBeInTheDocument();
  });

  it('shows the section-picker empty state until a section is chosen', () => {
    renderWithProviders(<AttendancePage />);
    // The Users icon empty state copy keyed at attendance.selectSectionFirst.
    expect(screen.getByText('Choose a section to take attendance')).toBeInTheDocument();
  });

  it('preselects the only permitted section and loads it without a manual choice', () => {
    hookState.sections = [sectionOption('A')];
    renderWithProviders(<AttendancePage />);
    expect(screen.queryByText('Choose a section to take attendance')).not.toBeInTheDocument();
    expect(sessionsForSection).toHaveBeenLastCalledWith('A');
  });

  it('shows the no-assignment state and never requests a section without permitted sections', () => {
    hookState.sections = [];
    renderWithProviders(<AttendancePage />);
    expect(screen.getByTestId('attendance-no-assigned-sections')).toBeInTheDocument();
    expect(sessionsForSection).not.toHaveBeenCalledWith(expect.any(String));
  });

  it('explains that a past-day register needs an administrator', async () => {
    hookState.sections = [sectionOption('A')];
    openSession.mockRejectedValueOnce(
      new CombinedGraphQLErrors({
        errors: [{ message: 'denied', extensions: { code: 'ATTENDANCE_OVERRIDE_FORBIDDEN' } }],
      }),
    );
    renderWithProviders(<AttendancePage />);

    await userEvent.click(screen.getByTestId('attendance-open-session-btn'));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        'You cannot change this past date. A class teacher can mark an earlier day of their own section; only an administrator can reassign or delete it.',
      ),
    );
  });

  it('hides the feature when the current ability denies read on Attendance', () => {
    renderWithProviders(<AttendancePage />, {
      // Permissive manage on everything EXCEPT Attendance — closest to a
      // role without the attendance subject granted.
      abilityRules: [
        { action: 'manage', subject: 'all' },
        { action: 'read', subject: 'Attendance', inverted: true },
        { action: 'create', subject: 'Attendance', inverted: true },
        { action: 'update', subject: 'Attendance', inverted: true },
        { action: 'delete', subject: 'Attendance', inverted: true },
      ],
    });
    expect(screen.getByText('You do not have permission to view attendance.')).toBeInTheDocument();
    expect(screen.queryByTestId('attendance-title')).not.toBeInTheDocument();
  });
});
