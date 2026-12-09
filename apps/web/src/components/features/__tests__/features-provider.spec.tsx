import { FEATURE_KEYS } from '@roviq/common-types';
import { reportFeatureUnavailable } from '@roviq/graphql';
import { act, screen } from '@testing-library/react';
import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../__test-utils__/render-with-providers';
import { FeaturesProvider, useFeatures } from '../features-provider';
import { MyFeaturesDocument } from '../features-provider.generated';

function Shown() {
  const { features } = useFeatures();
  return <p>{features === null ? 'loading' : `[${features.join(',')}]`}</p>;
}

const answer = (myFeatures: string[]) => ({
  request: { query: MyFeaturesDocument },
  result: { data: { myFeatures } },
});

function renderProvider(mocks: Parameters<typeof renderWithProviders>[1]) {
  return renderWithProviders(
    <FeaturesProvider>
      <Shown />
    </FeaturesProvider>,
    mocks,
  );
}

describe('FeaturesProvider', () => {
  it('is loading until the answer, then keeps only catalogue keys', async () => {
    renderProvider({ apolloMocks: [answer(['examination.report_cards', 'retired.key'])] });

    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(await screen.findByText('[examination.report_cards]')).toBeInTheDocument();
  });

  it('opens every key when the read fails, since the server still refuses gated calls', async () => {
    renderProvider({
      apolloMocks: [
        { request: { query: MyFeaturesDocument }, result: { errors: [new GraphQLError('down')] } },
      ],
    });

    expect(await screen.findByText(`[${FEATURE_KEYS.join(',')}]`)).toBeInTheDocument();
  });

  it('reads again after the server refused a call with FEATURE_NOT_AVAILABLE', async () => {
    renderProvider({ apolloMocks: [answer(['examination.report_cards']), answer([])] });
    expect(await screen.findByText('[examination.report_cards]')).toBeInTheDocument();

    act(() => reportFeatureUnavailable());

    expect(await screen.findByText('[]')).toBeInTheDocument();
  });

  it('reads again when the window gets focus', async () => {
    renderProvider({ apolloMocks: [answer([]), answer(['examination.report_cards'])] });
    expect(await screen.findByText('[]')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(await screen.findByText('[examination.report_cards]')).toBeInTheDocument();
  });
});
