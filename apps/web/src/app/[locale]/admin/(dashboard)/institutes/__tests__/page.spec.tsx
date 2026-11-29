import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/adminInstitutes.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return { ...actual, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) };
});

vi.mock('../institute-filters', () => ({
  InstituteFilters: () => null,
  useInstituteFilters: () => [{}, vi.fn()],
}));
vi.mock('../deleted-institutes-dialog', () => ({ DeletedInstitutesDialog: () => null }));
vi.mock('../use-institutes', () => ({
  useInstitutes: () => ({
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
  }),
  useAdminInstituteCreated: () => ({ data: undefined }),
  useAdminInstituteApprovalRequested: () => ({ data: undefined }),
  useApproveInstitute: () => [vi.fn()],
  useRejectInstitute: () => [vi.fn()],
}));

import InstitutesPage from '../page';

const { adminInstitutes } = testIds;

function renderPage(searchParams = '') {
  return renderWithProviders(
    <NuqsTestingAdapter searchParams={searchParams}>
      <InstitutesPage />
    </NuqsTestingAdapter>,
  );
}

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
