import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import type * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../__test-utils__/render-with-providers';
import { FeatureGate } from '../feature-gate';
import { FeatureLocked } from '../feature-locked';
import { FeatureOfferDocument } from '../feature-locked.generated';

vi.mock('@roviq/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@roviq/i18n')>()),
  Link: ({ href, children, ...rest }: React.ComponentProps<'a'>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { features: ids } = testIds;
const KEY = 'examination.report_cards';

function gate() {
  return (
    <FeatureGate feature={KEY} fallback={<p>locked</p>}>
      <p>content</p>
    </FeatureGate>
  );
}

const noOffer = {
  request: { query: FeatureOfferDocument, variables: { feature: KEY } },
  result: { data: { featureOffer: null } },
};

describe('FeatureGate', () => {
  it('renders the children when the institute has the feature', () => {
    renderWithProviders(gate(), { features: [KEY] });

    expect(screen.getByText('content')).toBeInTheDocument();
    expect(screen.queryByText('locked')).toBeNull();
  });

  it('renders the fallback, not the children, when the institute lacks it', () => {
    renderWithProviders(gate(), { features: [] });

    expect(screen.getByText('locked')).toBeInTheDocument();
    expect(screen.queryByText('content')).toBeNull();
  });

  it('renders neither while the features load', () => {
    renderWithProviders(gate(), { features: null });

    expect(screen.queryByText('content')).toBeNull();
    expect(screen.queryByText('locked')).toBeNull();
  });
});

describe('FeatureLocked', () => {
  it('names the feature, keeps the data and sends a billing reader to Billing', async () => {
    renderWithProviders(<FeatureLocked feature={KEY} />, { apolloMocks: [noOffer] });

    expect(screen.getByText("Report cards: not in your institute's plan")).toBeInTheDocument();
    expect(screen.getByText(/Nothing is deleted/)).toBeInTheDocument();
    expect(screen.getByTestId(ids.lockedBillingLink)).toHaveAttribute(
      'href',
      expect.stringContaining('/billing'),
    );
    expect(screen.queryByTestId(ids.lockedAskAdmin)).toBeNull();
  });

  it('tells a member without the billing ability whom to ask', () => {
    renderWithProviders(<FeatureLocked feature={KEY} />, {
      apolloMocks: [noOffer],
      abilityRules: [{ action: 'read', subject: 'ReportCard' }],
    });

    expect(screen.getByTestId(ids.lockedAskAdmin)).toHaveTextContent(
      'Ask your institute admin to add Report cards to the plan.',
    );
    expect(screen.queryByTestId(ids.lockedBillingLink)).toBeNull();
  });

  it('shows the price, upgrade and trial when the reseller makes an offer', async () => {
    renderWithProviders(<FeatureLocked feature={KEY} />, {
      apolloMocks: [
        {
          request: { query: FeatureOfferDocument, variables: { feature: KEY } },
          result: {
            data: {
              featureOffer: {
                __typename: 'FeatureOffer',
                feature: KEY,
                amountPaise: '150000',
                currency: 'INR',
                interval: 'MONTHLY',
                trialDays: 14,
              },
            },
          },
        },
      ],
    });

    expect(await screen.findByTestId(ids.lockedPrice)).toHaveTextContent(/1,500.*per month/);
    expect(screen.getByTestId(ids.lockedUpgrade)).toBeInTheDocument();
    expect(screen.getByTestId(ids.lockedStartTrial)).toHaveTextContent('Start a 14-day trial');
    expect(screen.queryByTestId(ids.lockedBillingLink)).toBeNull();
  });

  it('has its copy in Hindi', () => {
    renderWithProviders(<FeatureLocked feature={KEY} />, { apolloMocks: [noOffer], locale: 'hi' });

    expect(screen.getByText('रिपोर्ट कार्ड: आपके संस्थान के प्लान में नहीं है')).toBeInTheDocument();
  });
});
