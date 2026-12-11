import { createClient } from 'graphql-ws';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../client';

vi.mock('graphql-ws', async (importOriginal) => {
  const actual = await importOriginal<typeof import('graphql-ws')>();
  return { ...actual, createClient: vi.fn(actual.createClient) };
});

describe('createApolloClient live socket', () => {
  it('creates the WebSocket client with a 30 second keep-alive ping', () => {
    createApolloClient({
      httpUrl: 'http://api.test/graphql',
      wsUrl: 'ws://api.test/graphql',
      getAccessToken: () => null,
      onAuthError: vi.fn(),
      onNetworkError: vi.fn(),
    });

    expect(vi.mocked(createClient)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createClient).mock.calls[0]?.[0]).toMatchObject({
      url: 'ws://api.test/graphql',
      keepAlive: 30_000,
    });
  });
});
