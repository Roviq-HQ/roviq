import { gql } from '@apollo/client/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../client';
import { onFeatureUnavailable } from '../feature-unavailable';

const QUERY = gql`
  query Cards {
    reportCards
  }
`;

function makeClient() {
  return createApolloClient({
    httpUrl: 'http://api.test/graphql',
    wsUrl: 'ws://api.test/graphql',
    getAccessToken: () => null,
    onAuthError: vi.fn(),
    onNetworkError: vi.fn(),
  });
}

function refusal(code: string): Response {
  return new Response(
    JSON.stringify({
      data: null,
      errors: [{ message: 'No', extensions: { code, feature: 'examination.report_cards' } }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

describe('onFeatureUnavailable', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should tell listeners when an operation is refused with FEATURE_NOT_AVAILABLE', async () => {
    fetchMock.mockResolvedValue(refusal('FEATURE_NOT_AVAILABLE'));
    const listener = vi.fn();
    const stop = onFeatureUnavailable(listener);

    await expect(makeClient().query({ query: QUERY })).rejects.toThrow('No');
    stop();

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('should not tell listeners about another refusal', async () => {
    fetchMock.mockResolvedValue(refusal('FORBIDDEN'));
    const listener = vi.fn();
    const stop = onFeatureUnavailable(listener);

    await expect(makeClient().query({ query: QUERY })).rejects.toThrow('No');
    stop();

    expect(listener).not.toHaveBeenCalled();
  });

  it('should stop telling a listener once it unsubscribed', async () => {
    fetchMock.mockResolvedValue(refusal('FEATURE_NOT_AVAILABLE'));
    const listener = vi.fn();
    onFeatureUnavailable(listener)();

    await expect(makeClient().query({ query: QUERY })).rejects.toThrow('No');

    expect(listener).not.toHaveBeenCalled();
  });
});
