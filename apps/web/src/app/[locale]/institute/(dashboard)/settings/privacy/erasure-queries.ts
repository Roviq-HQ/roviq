import { gql } from '@roviq/graphql';
import type {
  DataErasurePolicyQuery,
  DataErasurePreviewQuery,
  DataErasureRequestsQuery,
} from './erasure-queries.generated';

export const ERASURE_PAGE_SIZE = 25;

const REQUEST_FIELDS = gql`
  fragment ErasureRequestFields on DataErasureRequest {
    id
    studentProfileId
    channel
    status
    note
    requestedAt
    dueAt
    overdue
    requestedByCaller
    canWithdraw
    isOwnRequest
    requesterStillLinked
    decidedAt
    rejectionReason
    studentState
    policyVersion
    eraseItems
    completedAt
    failureCode
    student {
      firstName
      lastName
      admissionNumber
    }
    requestedBy {
      firstName
      lastName
      admissionNumber
    }
    guardian {
      firstName
      lastName
      admissionNumber
    }
    decidedBy {
      firstName
      lastName
      admissionNumber
    }
    report {
      filesRemoved
      filesKept
      items {
        key
        erased
        kept
        reason
      }
    }
  }
`;

export const DATA_ERASURE_AVAILABILITY = gql`
  query DataErasureAvailability {
    dataErasureAvailability {
      executionEnabled
      policySet
    }
  }
`;

export const DATA_ERASURE_POLICY = gql`
  query DataErasurePolicy {
    dataErasurePolicy {
      version
      savedAt
      savedBy {
        firstName
        lastName
        admissionNumber
      }
      rows {
        key
        enrolled
        left
      }
    }
  }
`;

export const SAVE_DATA_ERASURE_POLICY = gql`
  mutation SaveDataErasurePolicy($input: SaveDataErasurePolicyInput!) {
    saveDataErasurePolicy(input: $input) {
      version
      savedAt
      savedBy {
        firstName
        lastName
        admissionNumber
      }
      rows {
        key
        enrolled
        left
      }
    }
  }
`;

export const DATA_ERASURE_PREVIEW = gql`
  query DataErasurePreview($studentProfileId: ID!) {
    dataErasurePreview(studentProfileId: $studentProfileId) {
      studentState
      policySet
      policyVersion
      exact
      items {
        key
        ticked
        erased
        kept
        reason
      }
    }
  }
`;

export const DATA_ERASURE_REQUESTS = gql`
  query DataErasureRequests($filter: DataErasureFilterInput, $first: Int, $after: String) {
    dataErasureRequests(filter: $filter, first: $first, after: $after) {
      edges {
        cursor
        node {
          ...ErasureRequestFields
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
      totalCount
    }
  }
  ${REQUEST_FIELDS}
`;

export const DATA_ERASURE_REQUEST = gql`
  query DataErasureRequest($id: ID!) {
    dataErasureRequest(id: $id) {
      ...ErasureRequestFields
    }
  }
  ${REQUEST_FIELDS}
`;

export const REQUEST_DATA_ERASURE = gql`
  mutation RequestDataErasure($input: RequestDataErasureInput!) {
    requestDataErasure(input: $input) {
      ...ErasureRequestFields
    }
  }
  ${REQUEST_FIELDS}
`;

export const WITHDRAW_DATA_ERASURE = gql`
  mutation WithdrawDataErasureRequest($id: ID!) {
    withdrawDataErasureRequest(id: $id) {
      ...ErasureRequestFields
    }
  }
  ${REQUEST_FIELDS}
`;

export const APPROVE_DATA_ERASURE = gql`
  mutation ApproveDataErasureRequest(
    $id: ID!
    $expectedPolicyVersion: Int!
    $expectedStudentState: ErasureStudentState!
  ) {
    approveDataErasureRequest(
      id: $id
      expectedPolicyVersion: $expectedPolicyVersion
      expectedStudentState: $expectedStudentState
    ) {
      run
      request {
        ...ErasureRequestFields
      }
    }
  }
  ${REQUEST_FIELDS}
`;

export const REJECT_DATA_ERASURE = gql`
  mutation RejectDataErasureRequest($id: ID!, $input: RejectDataErasureInput!) {
    rejectDataErasureRequest(id: $id, input: $input) {
      ...ErasureRequestFields
    }
  }
  ${REQUEST_FIELDS}
`;

export const RETRY_DATA_ERASURE = gql`
  mutation RetryDataErasureRequest($id: ID!) {
    retryDataErasureRequest(id: $id) {
      run
      request {
        ...ErasureRequestFields
      }
    }
  }
  ${REQUEST_FIELDS}
`;

export type ErasureRequest =
  DataErasureRequestsQuery['dataErasureRequests']['edges'][number]['node'];
export type ErasurePreviewData = DataErasurePreviewQuery['dataErasurePreview'];
export type ErasureSetup = NonNullable<DataErasurePolicyQuery['dataErasurePolicy']>;
