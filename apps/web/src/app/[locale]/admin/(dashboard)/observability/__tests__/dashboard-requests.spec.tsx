import { cleanup, waitFor } from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../../../__test-utils__/render-with-providers';
import { ObservabilityDashboard } from '../observability-dashboard';

// The page's requests all count against the signed-in user's request limit (600 a minute).
const MOST_REQUESTS_PER_VIEW = 25;
let streamCount: number;
const streamNames = () =>
  Array.from({ length: streamCount }, (_, i) => `STREAM_${String(i).padStart(2, '0')}`);

vi.mock('../_components/dlq-tab', () => ({ DlqTab: () => null }));

let requests: number;

function metrics(endpoint: string) {
  if (endpoint === 'query_range') {
    return { status: 'success', data: { resultType: 'matrix', result: [] } };
  }
  return {
    status: 'success',
    data: {
      resultType: 'vector',
      result: streamNames().map((name) => ({ metric: { stream_name: name }, value: [1, '1'] })),
    },
  };
}

beforeEach(() => {
  requests = 0;
  streamCount = 31;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      requests += 1;
      const body = JSON.parse(String(init?.body)) as {
        query: string;
        variables: { endpoint?: string };
      };
      if (body.query.includes('adminObservabilityMetrics')) {
        return Response.json({
          data: { adminObservabilityMetrics: metrics(body.variables.endpoint ?? 'query') },
        });
      }
      if (body.query.includes('adminObservabilityAlerts')) {
        return Response.json({ data: { adminObservabilityAlerts: { data: { alerts: [] } } } });
      }
      return Response.json({
        data: { adminObservabilityLogs: { hits: [] }, adminObservabilityTraces: { hits: [] } },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function requestsOfTab(tab: string): Promise<number> {
  renderWithProviders(
    <NuqsTestingAdapter searchParams={`?tab=${tab}&refresh=Off`}>
      <ObservabilityDashboard />
    </NuqsTestingAdapter>,
  );
  await waitFor(() => expect(requests).toBeGreaterThan(0));
  // Let every panel of the tab finish its first read.
  let settled = -1;
  await waitFor(() => {
    const now = requests;
    const stable = now === settled;
    settled = now;
    expect(stable).toBe(true);
  });
  return requests;
}

describe('ObservabilityDashboard request count', () => {
  it.each(['overview', 'events', 'streams', 'traces-logs'])(
    'should make at most 25 requests for one view of the %s tab, with 31 streams',
    async (tab) => {
      const count = await requestsOfTab(tab);

      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(MOST_REQUESTS_PER_VIEW);
    },
  );

  it('should make as many requests for 3 streams as for 31', async () => {
    const withMany = await requestsOfTab('streams');
    cleanup();
    requests = 0;
    streamCount = 3;

    expect(await requestsOfTab('streams')).toBe(withMany);
  });
});
