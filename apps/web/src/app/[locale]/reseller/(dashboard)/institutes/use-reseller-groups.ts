import { ErrorCode } from '@roviq/common-types';
import { extractGraphQLErrorCode, gql, useApolloClient, useQuery } from '@roviq/graphql';
import { rereadPages } from './reread-pages';
import type {
  ResellerGroupDetailQuery,
  ResellerGroupDetailQueryVariables,
  ResellerGroupNameQuery,
  ResellerGroupNameQueryVariables,
  ResellerGroupOptionsQuery,
  ResellerGroupOptionsQueryVariables,
  ResellerGroupPagesQuery,
  ResellerGroupPagesQueryVariables,
} from './use-reseller-groups.generated';

export const RESELLER_GROUP_OPTIONS = gql`
  query ResellerGroupOptions($filter: ResellerInstituteGroupFilterInput) {
    resellerListInstituteGroups(filter: $filter) {
      edges {
        node {
          id
          name
        }
      }
    }
  }
`;

/** The first matches of a search, for a picker. */
export function useResellerGroupOptions({
  search,
  ownedOnly,
}: {
  search: string;
  ownedOnly?: boolean;
}) {
  const { data, previousData, loading, error } = useQuery<
    ResellerGroupOptionsQuery,
    ResellerGroupOptionsQueryVariables
  >(RESELLER_GROUP_OPTIONS, {
    variables: { filter: { first: 50, search: search || null, ownedOnly: ownedOnly ?? null } },
  });
  const edges = (data ?? previousData)?.resellerListInstituteGroups.edges ?? [];
  return {
    options: edges.map(({ node }) => ({ value: node.id, label: node.name })),
    loading,
    error,
  };
}

export const RESELLER_GROUP_NAME = gql`
  query ResellerGroupName($id: ID!) {
    resellerGetInstituteGroup(id: $id) {
      id
      name
    }
  }
`;

/** The name of one group, for a chosen id that the picker's matches do not hold. */
export function useResellerGroupName(id: string | null): { name: string | null; isGone: boolean } {
  const { data, error } = useQuery<ResellerGroupNameQuery, ResellerGroupNameQueryVariables>(
    RESELLER_GROUP_NAME,
    { variables: { id: id ?? '' }, skip: !id },
  );
  return {
    name: data?.resellerGetInstituteGroup.name ?? null,
    isGone: extractGraphQLErrorCode(error) === ErrorCode.INSTITUTE_GROUP_NOT_FOUND,
  };
}

const RESELLER_GROUP_PAGES = gql`
  query ResellerGroupPages($filter: ResellerInstituteGroupFilterInput) {
    resellerListInstituteGroups(filter: $filter) {
      edges {
        node {
          id
          name
          code
          type
          instituteCount
        }
      }
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const GROUPS_PER_PAGE = 20;

/** The groups the reseller sees, page by page. */
export function useResellerGroupPages() {
  const client = useApolloClient();
  const { data, loading, error, fetchMore, refetch } = useQuery<
    ResellerGroupPagesQuery,
    ResellerGroupPagesQueryVariables
  >(RESELLER_GROUP_PAGES, { variables: { filter: { first: GROUPS_PER_PAGE } } });
  const page = data?.resellerListInstituteGroups;
  const refresh = () =>
    rereadPages(Math.max(page?.edges.length ?? 0, GROUPS_PER_PAGE), async (filter) => {
      const result = await client.query<ResellerGroupPagesQuery, ResellerGroupPagesQueryVariables>({
        query: RESELLER_GROUP_PAGES,
        variables: { filter },
        fetchPolicy: 'network-only',
        // A request already under way was read before the event.
        context: { queryDeduplication: false },
      });
      return result.data?.resellerListInstituteGroups.pageInfo;
    });
  return {
    groups: page?.edges.map(({ node }) => node) ?? [],
    totalCount: page?.totalCount ?? 0,
    hasNextPage: page?.pageInfo.hasNextPage ?? false,
    loading,
    error,
    refetch,
    refresh,
    loadMore: () =>
      fetchMore({
        variables: { filter: { first: GROUPS_PER_PAGE, after: page?.pageInfo.endCursor } },
      }),
  };
}

const RESELLER_GROUP_DETAIL = gql`
  query ResellerGroupDetail($id: ID!) {
    resellerGetInstituteGroup(id: $id) {
      id
      name
      code
      type
      status
      registrationNumber
      registrationState
      resellerId
      instituteCount
    }
  }
`;

export function useResellerGroup(id: string) {
  const { data, loading, error, refetch } = useQuery<
    ResellerGroupDetailQuery,
    ResellerGroupDetailQueryVariables
  >(RESELLER_GROUP_DETAIL, { variables: { id } });
  return { group: data?.resellerGetInstituteGroup, loading, error, refetch };
}
