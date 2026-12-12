import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emitRefreshNow } from '../polling';
import { useInstantQuery, useInstantVectorQuery } from '../prom';

let answer: () => Response;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => answer()),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const refused = () =>
  Response.json(
    { errors: [{ message: 'Too many requests. Try again in 32 seconds.' }] },
    { status: 429 },
  );

function vectorOf(values: Record<string, number>) {
  return Response.json({
    data: {
      adminObservabilityMetrics: {
        status: 'success',
        data: {
          resultType: 'vector',
          result: Object.entries(values).map(([name, value]) => ({
            metric: { stream_name: name },
            value: [1, String(value)],
          })),
        },
      },
    },
  });
}

describe('useInstantVectorQuery', () => {
  it('should answer one value per label value from one request', async () => {
    answer = () => vectorOf({ A: 3, B: 5 });

    const { result } = renderHook(() => useInstantVectorQuery('q', 'stream_name', null));

    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(result.current.data).toEqual(
      new Map([
        ['A', 3],
        ['B', 5],
      ]),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('should keep the last data and report no error when a refresh is refused', async () => {
    answer = () => vectorOf({ A: 3 });
    const { result } = renderHook(() => useInstantVectorQuery('q', 'stream_name', null));
    await waitFor(() => expect(result.current.data).not.toBeNull());

    answer = refused;
    act(() => emitRefreshNow());

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(result.current.data).toEqual(new Map([['A', 3]]));
    expect(result.current.error).toBeNull();
  });

  it('should report the error when the first read is refused', async () => {
    answer = refused;

    const { result } = renderHook(() => useInstantVectorQuery('q', 'stream_name', null));

    await waitFor(() =>
      expect(result.current.error).toBe('Too many requests. Try again in 32 seconds.'),
    );
    expect(result.current.data).toBeNull();
  });
});

describe('useInstantQuery', () => {
  it('should keep its value when a later read throws', async () => {
    answer = () => vectorOf({ A: 7 });
    const { result } = renderHook(() => useInstantQuery('q', null));
    await waitFor(() => expect(result.current.data).toBe(7));

    answer = () => {
      throw new Error('network down');
    };
    act(() => emitRefreshNow());

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(result.current.data).toBe(7);
    expect(result.current.error).toBeNull();
  });

  it('should keep its value when a later read is refused', async () => {
    answer = () => vectorOf({ A: 7 });
    const { result } = renderHook(() => useInstantQuery('q', null));
    await waitFor(() => expect(result.current.data).toBe(7));

    answer = refused;
    act(() => emitRefreshNow());

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(result.current.data).toBe(7);
    expect(result.current.error).toBeNull();
  });
});
