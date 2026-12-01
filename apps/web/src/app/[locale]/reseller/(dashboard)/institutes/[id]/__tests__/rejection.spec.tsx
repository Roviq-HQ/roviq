import '@testing-library/jest-dom/vitest';
import type { AppAbility } from '@roviq/common-types';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor } from '@testing-library/react';
import { controlledLink } from '@web/__test-utils__/controlled-link';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const refetch = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  status: 'REJECTED',
  rejection: null as { reason: string; rejectedAt: string } | null,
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
        setupStatus: 'PENDING',
        structureFramework: 'TRADITIONAL',
        timezone: 'Asia/Kolkata',
        currency: 'INR',
        group: null,
        firstAdmin: null,
        rejection: state.rejection,
        contact: { phones: [], emails: [] },
        address: null,
        identifiers: [],
        affiliations: [],
      },
    },
    loading: false,
    refetch,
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
const READ_ONLY: AppAbility['rules'] = [{ action: 'read', subject: 'Institute' }];

beforeEach(() => {
  refetch.mockReset();
  state.status = 'REJECTED';
  state.rejection = {
    reason: 'The certificate is not readable',
    rejectedAt: '2026-11-30T06:00:00.000Z',
  };
});

describe('a rejected institute of a reseller (ROV-199)', () => {
  it('says when and why, and where to send a new one', () => {
    renderWithProviders(<ResellerInstituteDetailPage />);
    const notice = screen.getByTestId(ids.rejection);
    expect(notice).toHaveTextContent('This institute was rejected on 30/11/2026');
    expect(notice).toHaveTextContent('Reason: The certificate is not readable');
    expect(screen.getByTestId(ids.rejectionNewRequest)).toHaveAttribute('href', '/institutes/new');
  });

  it('says it in Hindi', () => {
    renderWithProviders(<ResellerInstituteDetailPage />, { locale: 'hi' });
    expect(screen.getByTestId(ids.rejection)).toHaveTextContent('यह संस्थान 30/11/2026 को रिजेक्ट हुआ');
  });

  it('offers no new request to a role that cannot send one', () => {
    renderWithProviders(<ResellerInstituteDetailPage />, { abilityRules: READ_ONLY });
    expect(screen.getByTestId(ids.rejection)).toBeInTheDocument();
    expect(screen.queryByTestId(ids.rejectionNewRequest)).not.toBeInTheDocument();
  });

  it('shows nothing for an institute that was not rejected', () => {
    state.status = 'PENDING_APPROVAL';
    state.rejection = null;
    renderWithProviders(<ResellerInstituteDetailPage />);
    expect(screen.queryByTestId(ids.rejection)).not.toBeInTheDocument();
  });

  it('reads the reason again when the status changes while the page is open', async () => {
    const server = controlledLink();
    const EVENT = 'ResellerInstituteStatusChanged';
    renderWithProviders(<ResellerInstituteDetailPage />, { apolloLink: server.link });
    await waitFor(() => expect(server.count(EVENT)).toBe(1));

    server.deliver(EVENT, {
      resellerInstituteStatusChanged: {
        __typename: 'InstituteModel',
        id: 'inst-1',
        status: 'REJECTED',
      },
    });

    await waitFor(() => expect(refetch).toHaveBeenCalled());
  });
});
