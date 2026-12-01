import { gql } from '@apollo/client/core';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../client';

const QUERY = gql`
  query ResellerAuditLogs($filter: AuditLogFilterInput, $first: Int, $after: String) {
    resellerAuditLogs(filter: $filter, first: $first, after: $after) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        cursor
        node {
          id
        }
      }
    }
  }
`;

interface Data {
  resellerAuditLogs: {
    totalCount: number;
    edges: { cursor: string; node: { id: string } }[];
  };
}

const { cache } = createApolloClient({
  httpUrl: 'http://api.test/graphql',
  wsUrl: 'ws://api.test/graphql',
  getAccessToken: () => null,
  onAuthError: vi.fn(),
  onNetworkError: vi.fn(),
});

const write = (tenantId: string, after: string | undefined, ids: string[], next: string | null) =>
  cache.writeQuery({
    query: QUERY,
    variables: { filter: { tenantId }, first: 2, ...(after && { after }) },
    data: {
      resellerAuditLogs: {
        __typename: 'AuditLogConnection',
        totalCount: 3,
        pageInfo: { __typename: 'PageInfo', hasNextPage: next !== null, endCursor: next },
        edges: ids.map((id) => ({
          __typename: 'AuditLogEdge',
          cursor: id,
          node: { __typename: 'AuditLog', id },
        })),
      },
    },
  });

const read = (tenantId: string) => {
  const data = cache.readQuery<Data>({
    query: QUERY,
    variables: { filter: { tenantId }, first: 2 },
  });
  return data?.resellerAuditLogs.edges.map((edge) => edge.node.id);
};

describe('resellerAuditLogs in the app’s cache', () => {
  it('should append the next page, and keep another filter’s entries apart', () => {
    write('a', undefined, ['a1', 'a2'], 'a2');
    write('b', undefined, ['b1'], null);
    write('a', 'a2', ['a3'], null);

    expect(read('a')).toEqual(['a1', 'a2', 'a3']);
    expect(read('b')).toEqual(['b1']);
  });
});
