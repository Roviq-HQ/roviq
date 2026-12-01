import { gql, useQuery } from '@roviq/graphql';
import type {
  ResellerGroupNameQuery,
  ResellerGroupNameQueryVariables,
  ResellerGroupOptionsQuery,
  ResellerGroupOptionsQueryVariables,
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
