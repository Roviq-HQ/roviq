import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/adminInstitutes.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return { ...actual, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) };
});

// The pickers load their own options; the filters under test are the rest of the toolbar.
vi.mock('../_components/reseller-combobox', () => ({ ResellerCombobox: () => null }));
vi.mock('../_components/institute-group-combobox', () => ({ InstituteGroupCombobox: () => null }));
vi.mock('../deleted-institutes-dialog', () => ({ DeletedInstitutesDialog: () => null }));
const useInstitutes = vi.hoisted(() => vi.fn());
vi.mock('../use-institutes', () => ({
  useInstitutes,
  useAdminInstituteCreated: () => ({ data: undefined }),
  useAdminInstituteApprovalRequested: () => ({ data: undefined }),
  useApproveInstitute: () => [vi.fn()],
  useRejectInstitute: () => [vi.fn()],
}));

import InstitutesPage from '../page';

const { adminInstitutes } = testIds;

const LOADED = {
  institutes: [
    {
      id: 'i1',
      name: { en: 'Saraswati Vidya Mandir' },
      code: 'SVM-1',
      type: 'SCHOOL',
      status: 'PENDING_APPROVAL',
      resellerName: 'Acme Partners',
      groupName: null,
      affiliations: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  totalCount: 1,
  hasNextPage: false,
  loading: false,
  loadMore: vi.fn(),
  refetch: vi.fn(),
};

beforeEach(() => {
  useInstitutes.mockReset();
  useInstitutes.mockReturnValue(LOADED);
});

// `hasMemory` re-renders the adapter after mount, which empties nuqs' queue of link updates;
// a test of an update made on mount turns it off.
function renderPage(searchParams = '', hasMemory = true) {
  const onUrlUpdate = vi.fn();
  renderWithProviders(
    <NuqsTestingAdapter searchParams={searchParams} onUrlUpdate={onUrlUpdate} hasMemory={hasMemory}>
      <InstitutesPage />
    </NuqsTestingAdapter>,
  );
  return onUrlUpdate;
}

const lastFilter = () => useInstitutes.mock.lastCall?.[0].filter;

describe('InstitutesPage cards on a phone (ROV-236)', () => {
  it('shows name, code, reseller and status, and opens the detail', () => {
    renderPage();
    const card = within(screen.getByTestId(adminInstitutes.card('i1')));
    expect(card.getByRole('link', { name: 'Saraswati Vidya Mandir' })).toHaveAttribute(
      'href',
      '/en/institutes/i1',
    );
    expect(card.getByText('SVM-1')).toBeInTheDocument();
    expect(card.getByText('Acme Partners')).toBeInTheDocument();
    expect(card.getByText(messages.statuses.PENDING_APPROVAL)).toBeInTheDocument();
    expect(screen.queryByTestId(adminInstitutes.cardApproveBtn('i1'))).not.toBeInTheDocument();
  });

  it('approves and rejects from the cards of the pending tab', async () => {
    renderPage('?tab=pendingApproval');
    await userEvent.click(screen.getByTestId(adminInstitutes.cardApproveBtn('i1')));
    expect(
      await screen.findByRole('alertdialog', { name: messages.approval.approveTitle }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: messages.actions.cancel }));

    await userEvent.click(screen.getByTestId(adminInstitutes.cardRejectBtn('i1')));
    expect(
      await screen.findByRole('alertdialog', { name: messages.approval.rejectTitle }),
    ).toBeInTheDocument();
  });
});

describe('InstitutesPage filters in the link', () => {
  it('reads the filters from the link into the list query', () => {
    renderPage('?status=ACTIVE&type=SCHOOL&board=cbse&state=Haryana&createdAfter=2026-01-01');

    expect(lastFilter()).toEqual({
      status: ['ACTIVE'],
      type: 'SCHOOL',
      affiliationBoard: 'cbse',
      state: 'Haryana',
      createdAfter: new Date('2026-01-01'),
    });
    expect(screen.getByRole('combobox', { name: messages.filters.allStatuses })).toHaveTextContent(
      messages.statuses.ACTIVE,
    );
    expect(screen.getByRole('combobox', { name: messages.filters.allTypes })).toHaveTextContent(
      messages.types.SCHOOL,
    );
    expect(screen.getByLabelText(messages.filters.state)).toHaveValue('Haryana');
  });

  it('drops a status, type or board the list does not offer, from the query and the link', async () => {
    const onUrlUpdate = renderPage('?status=GONE&type=FACTORY&board=xyz&state=Haryana', false);

    expect(lastFilter()).toEqual({ state: 'Haryana' });
    await waitFor(() =>
      expect(onUrlUpdate.mock.lastCall?.[0].searchParams.toString()).toBe('state=Haryana'),
    );
  });

  it('writes a filter to the link and the list query', async () => {
    const onUrlUpdate = renderPage();
    await userEvent.type(screen.getByLabelText(messages.filters.district), 'Gurgaon');

    await waitFor(() =>
      expect(onUrlUpdate.mock.lastCall?.[0].searchParams.get('district')).toBe('Gurgaon'),
    );
    expect(lastFilter()).toEqual({ district: 'Gurgaon' });
  });

  it('lists only pending institutes on the approval tab, whatever status the link names', () => {
    renderPage('?tab=pendingApproval&status=ACTIVE');
    expect(lastFilter()).toEqual({ status: ['PENDING_APPROVAL'] });
  });

  it('types a state key by key into the link', async () => {
    const onUrlUpdate = renderPage();
    await userEvent.type(screen.getByLabelText(messages.filters.state), 'Haryana');

    await waitFor(() =>
      expect(onUrlUpdate.mock.lastCall?.[0].searchParams.get('state')).toBe('Haryana'),
    );
    expect(lastFilter()).toEqual({ state: 'Haryana' });
  });

  it('clears every filter at once', async () => {
    const onUrlUpdate = renderPage('?status=ACTIVE&search=sara&state=Haryana&district=Gurgaon');
    await userEvent.click(screen.getByRole('button', { name: messages.filters.clearFilters }));

    await waitFor(() => expect(onUrlUpdate.mock.lastCall?.[0].searchParams.toString()).toBe(''));
    expect(lastFilter()).toBeUndefined();
    for (const label of [messages.filters.state, messages.filters.district]) {
      expect(screen.getByLabelText(label)).toHaveValue('');
    }
    expect(screen.getByPlaceholderText(messages.filters.search)).toHaveValue('');
    expect(
      screen.queryByRole('button', { name: messages.filters.clearFilters }),
    ).not.toBeInTheDocument();
  });
});
