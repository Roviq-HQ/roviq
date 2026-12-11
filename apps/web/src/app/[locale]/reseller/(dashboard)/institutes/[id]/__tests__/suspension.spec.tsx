import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  status: 'SUSPENDED',
  suspensionSource: null as string | null,
}));

vi.mock('../../use-reseller-institutes', () => ({
  useResellerInstitute: () => ({
    data: {
      resellerGetInstitute: {
        id: 'inst-1',
        name: { en: 'Sunrise Academy' },
        code: 'SUN-01',
        type: 'SCHOOL',
        status: state.status,
        suspensionSource: state.suspensionSource,
        setupStatus: 'COMPLETED',
        structureFramework: 'TRADITIONAL',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        group: null,
        firstAdmin: null,
        rejection: null,
        contact: { phones: [], emails: [] },
        address: null,
        identifiers: [],
        affiliations: [],
      },
    },
    loading: false,
    refetch: vi.fn(),
  }),
  useResellerSuspendInstitute: () => [vi.fn()],
  useResellerReactivateInstitute: () => [vi.fn()],
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useParams: () => ({ id: 'inst-1' }),
}));

vi.mock('nuqs', () => ({
  parseAsString: { withDefault: () => ({}) },
  useQueryState: () => ['overview', vi.fn()],
}));

import ResellerInstituteDetailPage from '../page';

const ids = testIds.resellerInstituteDetail;

beforeEach(() => {
  state.status = 'SUSPENDED';
  state.suspensionSource = null;
});

describe('a suspended institute of a reseller (ROV-369)', () => {
  it('offers Reactivate for a suspension the reseller set, with no notice', () => {
    state.suspensionSource = 'RESELLER';
    renderWithProviders(<ResellerInstituteDetailPage />);
    expect(screen.getByTestId(ids.reactivateBtn)).toBeInTheDocument();
    expect(screen.queryByTestId(ids.suspension)).not.toBeInTheDocument();
  });

  it.each([
    ['the platform', 'PLATFORM'],
    ['nobody recorded', null],
  ])('says only Campilot can lift a suspension %s set, and offers no Reactivate', (_l, source) => {
    state.suspensionSource = source;
    renderWithProviders(<ResellerInstituteDetailPage />);
    const notice = screen.getByTestId(ids.suspension);
    expect(notice).toHaveTextContent('Campilot suspended this institute');
    expect(notice).toHaveTextContent('Contact Campilot support');
    expect(screen.queryByTestId(ids.reactivateBtn)).not.toBeInTheDocument();
    expect(screen.queryByTestId(ids.suspensionAssignPlan)).not.toBeInTheDocument();
  });

  it('says a plan lifts a billing suspension, and links to subscriptions', () => {
    state.suspensionSource = 'BILLING';
    renderWithProviders(<ResellerInstituteDetailPage />);
    expect(screen.getByTestId(ids.suspension)).toHaveTextContent('Assign it a plan');
    expect(screen.getByTestId(ids.suspensionAssignPlan)).toHaveAttribute(
      'href',
      '/billing/subscriptions',
    );
    expect(screen.queryByTestId(ids.reactivateBtn)).not.toBeInTheDocument();
  });

  it('says it in Hindi', () => {
    state.suspensionSource = 'BILLING';
    renderWithProviders(<ResellerInstituteDetailPage />, { locale: 'hi' });
    expect(screen.getByTestId(ids.suspension)).toHaveTextContent('बिलिंग ने इस संस्थान को सस्पेंड किया है');
  });

  it('shows no notice for an active institute', () => {
    state.status = 'ACTIVE';
    renderWithProviders(<ResellerInstituteDetailPage />);
    expect(screen.queryByTestId(ids.suspension)).not.toBeInTheDocument();
  });
});
