import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIME_RANGES } from '../../_lib/constants';
import { StreamsPanel } from '../streams-panel';

const STREAMS = Array.from({ length: 31 }, (_, i) => `STREAM_${String(i).padStart(2, '0')}`);
const RANGE = TIME_RANGES[1];

interface Sent {
  query: string;
  endpoint: string;
}

let sent: Sent[];

function vector(figure: (index: number) => number) {
  return {
    status: 'success',
    data: {
      resultType: 'vector',
      result: STREAMS.map((name, index) => ({
        metric: { stream_name: name },
        value: [1, String(figure(index))],
      })),
    },
  };
}

function answerFor(query: string, endpoint: string) {
  if (endpoint === 'query_range') {
    return { status: 'success', data: { resultType: 'matrix', result: [] } };
  }
  if (query.includes('total_messages')) return vector((index) => 1000 + index);
  if (query.includes('consumer_count')) return vector(() => 2);
  return vector(() => 0);
}

beforeEach(() => {
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        variables: { query: string; endpoint: string };
      };
      sent.push({ query: body.variables.query, endpoint: body.variables.endpoint });
      return Response.json({
        data: {
          adminObservabilityMetrics: answerFor(body.variables.query, body.variables.endpoint),
        },
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('StreamsPanel', () => {
  it('should make seven requests for 31 streams, one per figure', async () => {
    render(<StreamsPanel range={RANGE} refreshMs={null} />);

    await waitFor(() => expect(screen.getByTitle('STREAM_30')).toBeInTheDocument());
    expect(sent).toHaveLength(7);
    expect(sent.filter((request) => request.endpoint === 'query')).toHaveLength(6);
    expect(sent.filter((request) => request.endpoint === 'query_range')).toHaveLength(1);
    for (const request of sent) expect(request.query).toContain('by (stream_name)');
  });

  it('should show each stream its own figures', async () => {
    render(<StreamsPanel range={RANGE} refreshMs={null} />);

    await waitFor(() => expect(screen.getByTitle('STREAM_30')).toBeInTheDocument());
    // 1000 + index, shown in thousands with one decimal.
    await waitFor(() => expect(screen.getAllByText('1.0K')).toHaveLength(31));
    expect(screen.getAllByTitle(/^STREAM_\d\d$/)).toHaveLength(31);
  });
});
