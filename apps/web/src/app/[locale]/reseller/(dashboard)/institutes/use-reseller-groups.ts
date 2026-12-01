import { gql, useQuery } from '@roviq/graphql';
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

const RESELLER_GROUP_OPTIONS = gql`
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

const RESELLER_GROUP_NAME = gql`
  query ResellerGroupName($id: ID!) {
    resellerGetInstituteGroup(id: $id) {
      id
      name
    }
  }
`;

/** The name of one group, for a chosen id that the picker's matches do not hold. */
export function useResellerGroupName(id: string | null): string | null {
  const { data } = useQuery<ResellerGroupNameQuery, ResellerGroupNameQueryVariables>(
    RESELLER_GROUP_NAME,
    { variables: { id: id ?? '' }, skip: !id },
  );
  return data?.resellerGetInstituteGroup.name ?? null;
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
  const { data, loading, error, fetchMore, refetch } = useQuery<
    ResellerGroupPagesQuery,
    ResellerGroupPagesQueryVariables
  >(RESELLER_GROUP_PAGES, { variables: { filter: { first: GROUPS_PER_PAGE } } });
  const page = data?.resellerListInstituteGroups;
  return {
    groups: page?.edges.map(({ node }) => node) ?? [],
    totalCount: page?.totalCount ?? 0,
    hasNextPage: page?.pageInfo.hasNextPage ?? false,
    loading,
    error,
    refetch,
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
