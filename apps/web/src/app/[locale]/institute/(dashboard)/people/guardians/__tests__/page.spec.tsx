/**
 * ROV-169 — Component tests for the guardian list page.
 *
 * The `use-guardians` hook module is mocked so this spec focuses on the
 * page's rendering + CASL gate + search input presence. Real Apollo wiring
 * is covered by integration + e2e specs.
 *
 * NOTE on messages: the test supplements a few translation keys the page
 * uses that are not yet authored in `messages/en/guardians.json`
 * (`accessDenied`, `addGuardian`, `totalCount`, a handful of column headers).
 * These are supplied inline so the component can render in isolation
 * without next-intl throwing on a missing key.
 */
import type { RawRuleOf } from '@casl/ability';
import type { AppAbility } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import baseMessages from '../../../../../../../../messages/en/guardians.json';
import { renderWithProviders } from '../../../../../../../__test-utils__/render-with-providers';

// ── next/navigation mocks ─────────────────────────────────
// next-intl 4.x eagerly calls `getRedirectFn(redirect)` at module init
// during `createNavigation()`, so the mock must expose `redirect`,
// `permanentRedirect`, `notFound`, and `RedirectType` even if unused.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/en/institute/people/guardians',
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
      defaults[key] = null;
    }
    return [defaults, vi.fn()];
  },
  parseAsString: { withDefault: () => ({}) },
  parseAsInteger: { withDefault: () => ({}) },
  parseAsBoolean: { withDefault: () => ({}) },
}));

// ── use-guardians hook mock ──────────────────────────────
const listed = vi.hoisted((): { guardians: GuardianListNode[] } => ({ guardians: [] }));
vi.mock('../use-guardians', () => ({
  useGuardians: () => ({ data: { listGuardians: listed.guardians }, loading: false }),
  useGuardian: () => ({ data: undefined, loading: false }),
}));

// Import AFTER mocks so they apply.
import GuardiansPage from '../page';
import type { GuardianListNode } from '../use-guardians';

const ACCESS_DENIED_TEXT = 'You do not have permission to view guardians';

const guardianMessages: Record<string, unknown> = {
  ...baseMessages,
  accessDenied: ACCESS_DENIED_TEXT,
  addGuardian: 'Add guardian',
  totalCount: '{count} guardians',
  columns: {
    ...(baseMessages.columns as Record<string, string>),
    photo: 'Photo',
    designation: 'Designation',
    educationLevel: 'Education level',
  },
};

// Minimal `common` namespace — the page calls `useTranslations('common')`
// even though our assertions don't target any specific common strings.
const commonMessages = { loading: 'Loading', error: 'Error' };

function renderPage(abilityRules?: RawRuleOf<AppAbility>[]) {
  return renderWithProviders(<GuardiansPage />, {
    messages: { guardians: guardianMessages, common: commonMessages },
    abilityRules,
  });
}

describe('GuardiansPage (component)', () => {
  it('renders the page title', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: /^guardians$/i, level: 1 })).toBeInTheDocument();
  });

  it('labels the employer column in domain language', () => {
    renderPage();
    expect(baseMessages.columns.organization).toBe('Employer');
    expect(screen.getAllByText('Employer').length).toBeGreaterThan(0);
    expect(screen.queryByText(/organi[sz]ation/i)).not.toBeInTheDocument();
  });

  it('renders the search input', () => {
    renderPage();
    const filters = baseMessages.filters as Record<string, string>;
    expect(screen.getByPlaceholderText(filters.searchByNameOrPhone)).toBeInTheDocument();
  });

  it('shows access denied when ability does not include Guardian:read', () => {
    renderPage([{ action: 'read', subject: 'Institute' }]);
    expect(screen.getByText(ACCESS_DENIED_TEXT)).toBeInTheDocument();
  });

  describe('cards on a phone (ROV-236)', () => {
    const guardian: GuardianListNode = {
      id: 'g1',
      userId: 'u1',
      membershipId: 'm1',
      firstName: { en: 'Meera' },
      lastName: { en: 'Patel' },
      gender: null,
      profileImage: null,
      primaryPhone: '9876543210',
      linkedStudentCount: 2,
      occupation: 'Engineer',
      organization: null,
      designation: null,
      educationLevel: null,
      signInStatus: 'SIGNED_IN',
      signInDetailsSentAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      version: 1,
    };

    afterEach(() => {
      listed.guardians = [];
    });

    it('shows name, phone and number of children, and opens the detail', () => {
      listed.guardians = [guardian, { ...guardian, id: 'g2', primaryPhone: null }];
      renderPage();

      const card = within(screen.getByTestId(testIds.instituteGuardians.guardianCard('g1')));
      expect(card.getByRole('link', { name: 'Meera Patel' })).toHaveAttribute(
        'href',
        '/en/people/guardians/g1',
      );
      expect(card.getByText('9876543210')).toBeInTheDocument();
      expect(card.getByText('2')).toBeInTheDocument();
      // Only what the card is for; the rest stays in the table and the detail.
      expect(card.queryByText('Engineer')).not.toBeInTheDocument();

      expect(screen.getByTestId(testIds.instituteGuardians.guardianCard('g2'))).toHaveTextContent(
        baseMessages.notSet,
      );
    });
  });
});
