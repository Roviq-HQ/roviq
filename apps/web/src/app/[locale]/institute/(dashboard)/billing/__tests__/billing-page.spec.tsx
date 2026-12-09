/** The paid features listed on the institute's Billing page (#635). */
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { describe, expect, it, vi } from 'vitest';
import type { MySubscription } from '../use-billing';

const ACTIVE: MySubscription = {
  id: 'sub-1',
  tenantId: 'tenant-1',
  resellerId: 'reseller-1',
  planId: 'plan-1',
  status: 'ACTIVE',
  cancelReason: null,
  cancelledAt: null,
  pauseReason: null,
  pausedAt: null,
  trialEndsAt: null,
  currentPeriodStart: null,
  currentPeriodEnd: null,
  gatewayProvider: null,
  gatewaySubscriptionId: null,
  institute: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  plan: {
    id: 'plan-1',
    name: { en: 'Pro' },
    description: null,
    amount: '100000',
    currency: 'INR',
    interval: 'MONTHLY',
    trialDays: 0,
    sortOrder: 1,
    status: 'ACTIVE',
    version: 1,
    entitlements: { features: ['examination.report_cards'] },
    subscriberCount: null,
    activeSubscriberCount: null,
    deletedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
};

vi.mock('../use-billing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../use-billing')>()),
  useMySubscription: () => ({ subscription: ACTIVE, loading: false, error: undefined }),
}));

import InstituteBillingPage from '../page';

const { instituteBillingOverview: ids } = testIds;

describe('Institute billing page, paid features', () => {
  it('lists each paid feature the institute has', () => {
    renderWithProviders(<InstituteBillingPage />, { features: ['examination.report_cards'] });

    expect(screen.getByTestId(ids.paidFeature('examination.report_cards'))).toHaveTextContent(
      'Report cards',
    );
  });

  it('says so when the institute has none', () => {
    renderWithProviders(<InstituteBillingPage />, { features: [] });

    expect(screen.getByTestId(ids.paidFeatures)).toHaveTextContent(
      'Your plan includes no paid features.',
    );
  });

  it('leaves the list out while the features load', () => {
    renderWithProviders(<InstituteBillingPage />, { features: null });

    expect(screen.getByTestId(ids.subscriptionCard)).toBeInTheDocument();
    expect(screen.queryByTestId(ids.paidFeatures)).toBeNull();
  });
});
