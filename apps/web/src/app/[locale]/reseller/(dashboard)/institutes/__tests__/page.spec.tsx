import '@testing-library/jest-dom/vitest';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen, within } from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en/resellerInstitutes.json';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return { ...actual, useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }) };
});

vi.mock('../use-reseller-institutes', () => ({
  useResellerInstitutes: () => ({
    institutes: [
      {
        id: 'i1',
        name: { en: 'Saraswati Vidya Mandir' },
        code: 'SVM-1',
        type: 'SCHOOL',
        status: 'ACTIVE',
        groupName: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    totalCount: 1,
    hasNextPage: false,
    loading: false,
    loadMore: vi.fn(),
  }),
}));

import ResellerInstitutesPage from '../page';

describe('ResellerInstitutesPage cards on a phone (ROV-236)', () => {
  it('shows name, code and status, and opens the detail', () => {
    renderWithProviders(
      <NuqsTestingAdapter>
        <ResellerInstitutesPage />
      </NuqsTestingAdapter>,
    );
    const card = within(screen.getByTestId(testIds.resellerInstitutes.card('i1')));
    expect(card.getByRole('link', { name: 'Saraswati Vidya Mandir' })).toHaveAttribute(
      'href',
      '/en/institutes/i1',
    );
    expect(card.getByText('SVM-1')).toBeInTheDocument();
    expect(card.getByText(messages.statuses.ACTIVE)).toBeInTheDocument();
  });

  it('names the status and type filters', () => {
    renderWithProviders(
      <NuqsTestingAdapter>
        <ResellerInstitutesPage />
      </NuqsTestingAdapter>,
    );
    for (const name of [messages.filters.allStatuses, messages.filters.allTypes]) {
      expect(screen.getByRole('combobox', { name })).toBeInTheDocument();
    }
  });
});
