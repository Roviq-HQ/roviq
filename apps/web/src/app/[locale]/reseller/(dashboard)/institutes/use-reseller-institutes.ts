import type { ApolloCache, ApolloClient } from '@apollo/client';
import { gql, useApolloClient, useMutation, useQuery } from '@roviq/graphql';
import type {
  InstituteAffiliationModel,
  InstituteGroupConnection,
  InstituteGroupModel,
  InstituteIdentifierModel,
  InstituteModel,
  ResellerInstituteFilterInput,
} from '@roviq/graphql/generated';
import type {
  ResellerInstitutesQuery,
  ResellerInstitutesQueryVariables,
} from './use-reseller-institutes.generated';

// ─── List (lightweight — only columns data) ──────────────────────────────

const RESELLER_INSTITUTES_QUERY = gql`
  query ResellerInstitutes($filter: ResellerInstituteFilterInput) {
    resellerListInstitutes(filter: $filter) {
      edges {
        cursor
        node {
          id
          name
          code
          type
          status
          setupStatus
          groupId
          group {
            id
            name
          }
          createdAt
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

const PAGE_SIZE = 20;
/** The server's limit for one page. */
const MAX_PAGE_SIZE = 100;

export function useResellerInstitutes(filter?: ResellerInstituteFilterInput) {
  const client = useApolloClient();
  const { data, loading, error, fetchMore, refetch } = useQuery<
    ResellerInstitutesQuery,
    ResellerInstitutesQueryVariables
  >(RESELLER_INSTITUTES_QUERY, {
    variables: { filter: { first: PAGE_SIZE, ...filter } },
    notifyOnNetworkStatusChange: true,
  });

  const loadMore = () => {
    const endCursor = data?.resellerListInstitutes.pageInfo.endCursor;
    if (!endCursor) return;
    return fetchMore({
      variables: { filter: { first: PAGE_SIZE, ...filter, after: endCursor } },
    });
  };

  const loaded = data?.resellerListInstitutes.edges.length ?? 0;
  /** Reads every page on screen again, so the rows stay where they are. */
  const refresh = async () => {
    let missing = Math.max(loaded, PAGE_SIZE);
    let after: string | null = null;
    do {
      const first = Math.min(missing, MAX_PAGE_SIZE);
      const page: ApolloClient.QueryResult<ResellerInstitutesQuery> = await client.query<
        ResellerInstitutesQuery,
        ResellerInstitutesQueryVariables
      >({
        query: RESELLER_INSTITUTES_QUERY,
        variables: { filter: { ...filter, first, ...(after && { after }) } },
        fetchPolicy: 'network-only',
        // A request already under way was read before the event.
        context: { queryDeduplication: false },
      });
      const info = page.data?.resellerListInstitutes.pageInfo;
      missing -= first;
      after = info?.hasNextPage ? info.endCursor : null;
    } while (missing > 0 && after);
  };

  return {
    institutes: data?.resellerListInstitutes.edges.map((e) => e.node) ?? [],
    totalCount: data?.resellerListInstitutes.totalCount ?? 0,
    hasNextPage: data?.resellerListInstitutes.pageInfo.hasNextPage ?? false,
    loading,
    error,
    loadMore,
    refetch,
    refresh,
  };
}

// ─── Detail (fetches more fields) ────────────────────────────────────────

const RESELLER_INSTITUTE_QUERY = gql`
  query ResellerInstitute($id: ID!) {
    resellerGetInstitute(id: $id) {
      id
      name
      slug
      code
      type
      structureFramework
      setupStatus
      group { id name }
      firstAdmin { firstName lastName email phone detailsWithheld }
      identifiers { id type value issuingAuthority validFrom validTo }
      affiliations { id board affiliationStatus affiliationNumber grantedLevel validFrom validTo }
      contact { phones { countryCode number isPrimary isWhatsappEnabled label } emails { address isPrimary label } }
      address { line1 line2 line3 city district state postalCode country coordinates { lat lng } }
      timezone
      currency
      status
      createdAt
      updatedAt
    }
  }
`;

export function useResellerInstitute(id: string) {
  return useQuery<{ resellerGetInstitute: ResellerInstituteDetail }>(RESELLER_INSTITUTE_QUERY, {
    variables: { id },
    skip: !id,
  });
}

// ─── Mutations ───────────────────────────────────────────────────────────

const CREATE_INSTITUTE_REQUEST = gql`
  mutation ResellerCreateInstituteRequest($input: ResellerCreateInstituteRequestInput!) {
    resellerCreateInstituteRequest(input: $input) {
      id
      name
      code
      status
    }
  }
`;

const SUSPEND_INSTITUTE = gql`
  mutation SuspendInstitute($id: ID!) {
    resellerSuspendInstitute(id: $id) { id status }
  }
`;

const ACTIVATE_INSTITUTE = gql`
  mutation ResellerActivateInstitute($id: ID!) {
    resellerReactivateInstitute(id: $id) { id status }
  }
`;

export function useResellerCreateInstituteRequest() {
  return useMutation<
    {
      resellerCreateInstituteRequest: {
        id: string;
        name: Record<string, string>;
        code: string;
        status: string;
      };
    },
    { input: Record<string, unknown> }
  >(CREATE_INSTITUTE_REQUEST, { update: evictInstituteLists });
}

// Evicting the root field refetches every mounted institute list; naming `ResellerInstitutes`
// in `refetchQueries` warns when the list is not mounted (the request form).
function evictInstituteLists(cache: ApolloCache) {
  cache.evict({ id: 'ROOT_QUERY', fieldName: 'resellerListInstitutes' });
  cache.gc();
}

export function useResellerSuspendInstitute() {
  return useMutation<{ resellerSuspendInstitute: { id: string; status: string } }, { id: string }>(
    SUSPEND_INSTITUTE,
  );
}

export function useResellerReactivateInstitute() {
  return useMutation<
    { resellerReactivateInstitute: { id: string; status: string } },
    { id: string }
  >(ACTIVATE_INSTITUTE);
}

// ─── Institute Groups ────────────────────────────────────────────────────

const RESELLER_GROUPS_QUERY = gql`
  query ResellerInstituteGroups {
    resellerListInstituteGroups(filter: { first: 100 }) {
      edges {
        node {
          id
          name
          code
          type
          status
          registrationNumber
          instituteCount
          resellerId
        }
      }
      totalCount
    }
  }
`;

const CREATE_GROUP = gql`
  mutation ResellerCreateInstituteGroup($input: CreateInstituteGroupInput!) {
    resellerCreateInstituteGroup(input: $input) {
      id
      name
      code
      type
    }
  }
`;

export function useResellerInstituteGroups() {
  return useQuery<{
    resellerListInstituteGroups: InstituteGroupConnection;
  }>(RESELLER_GROUPS_QUERY);
}

export function useResellerCreateInstituteGroup() {
  return useMutation<
    { resellerCreateInstituteGroup: InstituteGroupModel },
    { input: Record<string, unknown> }
  >(CREATE_GROUP, { refetchQueries: ['ResellerInstituteGroups'] });
}

const ADD_INSTITUTE_TO_GROUP = gql`
  mutation ResellerAddInstituteToGroup($instituteId: ID!, $groupId: ID!) {
    resellerAddInstituteToGroup(instituteId: $instituteId, groupId: $groupId)
  }
`;

export function useResellerAddInstituteToGroup() {
  return useMutation<
    { resellerAddInstituteToGroup: boolean },
    { instituteId: string; groupId: string }
  >(ADD_INSTITUTE_TO_GROUP, {
    refetchQueries: ['ResellerInstituteGroups'],
    update: evictInstituteLists,
  });
}

const REMOVE_INSTITUTE_FROM_GROUP = gql`
  mutation ResellerRemoveInstituteFromGroup($instituteId: ID!) {
    resellerRemoveInstituteFromGroup(instituteId: $instituteId)
  }
`;

export function useResellerRemoveInstituteFromGroup() {
  return useMutation<{ resellerRemoveInstituteFromGroup: boolean }, { instituteId: string }>(
    REMOVE_INSTITUTE_FROM_GROUP,
    { refetchQueries: ['ResellerInstituteGroups'], update: evictInstituteLists },
  );
}

// ─── Types (codegen-derived) ─────────────────────────────────────────────────

export type ResellerInstituteNode =
  ResellerInstitutesQuery['resellerListInstitutes']['edges'][number]['node'];
export type ResellerInstituteIdentifier = InstituteIdentifierModel;
export type ResellerInstituteAffiliation = InstituteAffiliationModel;
export type ResellerInstituteDetail = InstituteModel & {
  identifiers?: InstituteIdentifierModel[];
  affiliations?: InstituteAffiliationModel[];
};
