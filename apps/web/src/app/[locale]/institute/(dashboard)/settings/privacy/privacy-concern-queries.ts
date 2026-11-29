import { gql } from '@roviq/graphql';
import type {
  ConcernMyProfileQuery,
  GrievancesQuery,
  MyGrievancesQuery,
} from './privacy-concern-queries.generated';

export const CONCERN_PAGE_SIZE = 25;

export const PRIVACY_CONTACT = gql`
  query PrivacyContact {
    privacyContact {
      name
      email
      phone
    }
  }
`;

export const UPDATE_PRIVACY_CONTACT = gql`
  mutation UpdatePrivacyContact($input: UpdatePrivacyContactInput!) {
    updatePrivacyContact(input: $input) {
      name
      email
      phone
    }
  }
`;

export const CONCERN_MY_PROFILE = gql`
  query ConcernMyProfile {
    myProfile {
      ... on MyGuardianProfile {
        type
        children {
          studentProfileId
          firstName
          lastName
        }
      }
    }
  }
`;

export const MY_GRIEVANCES = gql`
  query MyGrievances {
    myGrievances {
      id
      grievanceNumber
      category
      description
      status
      raisedAt
      dueAt
      overdue
      response
      resolvedAt
      studentNoLongerLinked
      student {
        firstName
        lastName
        admissionNumber
      }
    }
  }
`;

export const RAISE_GRIEVANCE = gql`
  mutation RaiseGrievance($input: RaiseGrievanceInput!) {
    raiseGrievance(input: $input) {
      id
      grievanceNumber
    }
  }
`;

export const GRIEVANCES = gql`
  query Grievances($filter: GrievanceFilterInput, $first: Int, $after: String) {
    grievances(filter: $filter, first: $first, after: $after) {
      edges {
        cursor
        node {
          id
          grievanceNumber
          category
          description
          status
          raisedAt
          dueAt
          overdue
          response
          resolvedAt
          student {
            firstName
            lastName
            admissionNumber
          }
          raisedBy {
            firstName
            lastName
            admissionNumber
          }
          resolvedBy {
            firstName
            lastName
            admissionNumber
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
      totalCount
    }
  }
`;

export const GRIEVANCE = gql`
  query Grievance($id: ID!) {
    grievance(id: $id) {
      id
      grievanceNumber
      category
      description
      status
      raisedAt
      dueAt
      overdue
      response
      resolvedAt
      student {
        firstName
        lastName
        admissionNumber
      }
      raisedBy {
        firstName
        lastName
        admissionNumber
      }
      resolvedBy {
        firstName
        lastName
        admissionNumber
      }
    }
  }
`;

export const START_GRIEVANCE = gql`
  mutation StartGrievance($id: ID!) {
    startGrievance(id: $id) {
      id
      status
    }
  }
`;

export const RESOLVE_GRIEVANCE = gql`
  mutation ResolveGrievance($id: ID!, $input: ResolveGrievanceInput!) {
    resolveGrievance(id: $id, input: $input) {
      id
      status
      response
      resolvedAt
      overdue
      resolvedBy {
        firstName
        lastName
        admissionNumber
      }
    }
  }
`;

export type MyConcern = MyGrievancesQuery['myGrievances'][number];
export type Concern = GrievancesQuery['grievances']['edges'][number]['node'];
type GuardianProfile = Extract<
  ConcernMyProfileQuery['myProfile'],
  { __typename?: 'MyGuardianProfile' }
>;
export type ConcernChild = NonNullable<GuardianProfile['children']>[number];
