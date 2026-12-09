/** Both report-card pages of an institute whose plan lacks report cards (#635). */
import { testIds } from '@roviq/ui/testing/testid-registry';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@web/__test-utils__/render-with-providers';
import { FeatureOfferDocument } from '@web/components/features/feature-locked.generated';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({
  useReportCards: vi.fn(),
  useMyReportCards: vi.fn(),
  useReportCardPdf: vi.fn(),
}));
vi.mock('../use-examinations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../use-examinations')>()),
  useReportCards: hooks.useReportCards,
  useMyReportCards: hooks.useMyReportCards,
  useReportCardPdf: hooks.useReportCardPdf,
}));

import MyReportCardsPage from '../report-cards/my/page';
import ReportCardsPage from '../report-cards/page';

const KEY = 'examination.report_cards';
const noOffer = {
  request: { query: FeatureOfferDocument, variables: { feature: KEY } },
  result: { data: { featureOffer: null } },
};

describe.each([
  ['report cards', ReportCardsPage, testIds.instituteExaminations.reportCardsPage],
  ['my report cards', MyReportCardsPage, testIds.instituteExaminations.myReportCardsPage],
])('the %s page', (_name, Page, pageId) => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the locked screen and asks for no report card when the plan lacks it', () => {
    renderWithProviders(<Page />, { features: [], apolloMocks: [noOffer] });

    expect(screen.getByTestId(testIds.features.locked)).toBeInTheDocument();
    expect(screen.queryByTestId(pageId)).toBeNull();
    expect(hooks.useReportCards).not.toHaveBeenCalled();
    expect(hooks.useMyReportCards).not.toHaveBeenCalled();
    expect(hooks.useReportCardPdf).not.toHaveBeenCalled();
  });

  it('shows nothing while the features load', () => {
    renderWithProviders(<Page />, { features: null });

    expect(screen.queryByTestId(testIds.features.locked)).toBeNull();
    expect(screen.queryByTestId(pageId)).toBeNull();
    expect(hooks.useReportCards).not.toHaveBeenCalled();
    expect(hooks.useMyReportCards).not.toHaveBeenCalled();
  });
});
