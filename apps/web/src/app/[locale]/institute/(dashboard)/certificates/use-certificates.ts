import type { ApolloCache } from '@apollo/client';
import type { TcStatus } from '@roviq/common-types';
import { gql, useMutation, useQuery } from '@roviq/graphql';
import type {
  AcademicYearModel,
  CertificateModel,
  CertificateTemplateModel,
  ClearanceEntryObject,
  ListCertificateFilterInput,
  ListTcFilterInput,
  OverrideTcClearanceInput,
  PreviewCertificateInput,
  RecordTcClearanceInput,
  RequestCertificateInput,
  RequestDuplicateTcInput,
  RequestTcInput,
  StudentFilterInput,
  StudentModel,
  TcClearanceDecisionModel,
  TcClearanceRequestModel,
  TcModel,
} from '@roviq/graphql/generated';
import * as React from 'react';

// ─── TC (Transfer Certificate) ──────────────────────────────────────────────

const CLEARANCE_FIELDS = `
  department
  cleared
  decided
  overridden
  by
  byFirstName
  byLastName
  at
  notes
`;

const TC_FIELDS = `
  id
  tcSerialNumber
  status
  reason
  isDuplicate
  isCounterSigned
  originalTcId
  pdf {
    id
  }
  verificationUrl
  academicYearId
  studentProfileId
  studentFirstName
  studentLastName
  standardName
  clearances { ${CLEARANCE_FIELDS} }
  tcData
  createdAt
`;

const LIST_TCS_QUERY = gql`
  query ListTCs($filter: ListTCFilterInput) {
    listTCs(filter: $filter) {
      ${TC_FIELDS}
    }
  }
`;

const GET_TC_QUERY = gql`
  query GetTCDetails($id: ID!) {
    getTCDetails(id: $id) {
      ${TC_FIELDS}
    }
  }
`;

const REQUEST_TC_MUTATION = gql`
  mutation RequestTC($input: RequestTCInput!) {
    requestTC(input: $input) {
      ${TC_FIELDS}
    }
  }
`;

const REQUEST_DUPLICATE_TC_MUTATION = gql`
  mutation RequestDuplicateTC($input: RequestDuplicateTCInput!) {
    requestDuplicateTC(input: $input) {
      ${TC_FIELDS}
    }
  }
`;

const APPROVE_TC_MUTATION = gql`
  mutation ApproveTC($id: ID!) {
    approveTC(id: $id) {
      ${TC_FIELDS}
    }
  }
`;

const REJECT_TC_MUTATION = gql`
  mutation RejectTC($id: ID!, $reason: String!) {
    rejectTC(id: $id, reason: $reason) {
      ${TC_FIELDS}
    }
  }
`;

const ISSUE_TC_MUTATION = gql`
  mutation IssueTC($id: ID!) {
    issueTC(id: $id) {
      ${TC_FIELDS}
    }
  }
`;

export type TcClearanceEntry = ClearanceEntryObject;

export type TCNode = TcModel;
export type TCListFilter = ListTcFilterInput;

/**
 * Statuses the issuance worker moves on by itself; the screen polls until the TC leaves them.
 * CLEARANCE_PENDING waits for people, which can take weeks.
 */
const WORKER_ADVANCED_STATUSES: ReadonlySet<TcStatus> = new Set<TcStatus>([
  'REQUESTED',
  'CLEARANCE_COMPLETE',
]);
export const TC_POLL_INTERVAL_MS = 3000;

export function isAdvancedByWorker(status: TcStatus) {
  return WORKER_ADVANCED_STATUSES.has(status);
}

/** Polls while `active`; Apollo's own `pollInterval` cannot stop once the data says so. */
function usePollWhile(
  active: boolean,
  query: { startPolling: (ms: number) => void; stopPolling: () => void },
) {
  const { startPolling, stopPolling } = query;
  React.useEffect(() => {
    if (!active) return;
    startPolling(TC_POLL_INTERVAL_MS);
    return () => stopPolling();
  }, [active, startPolling, stopPolling]);
}

// Evicting the root field refetches every mounted TC list; naming `ListTCs` in
// `refetchQueries` warns whenever the list is not mounted (the detail page).
function evictTcLists(cache: ApolloCache) {
  cache.evict({ id: 'ROOT_QUERY', fieldName: 'listTCs' });
  cache.gc();
}

export function useTCs(filter?: TCListFilter, options?: { skip?: boolean }) {
  const query = useQuery<{ listTCs: TCNode[] }>(LIST_TCS_QUERY, {
    variables: { filter: filter ?? {} },
    notifyOnNetworkStatusChange: true,
    skip: options?.skip,
  });
  const tcs = query.data?.listTCs ?? [];
  usePollWhile(
    tcs.some((tc) => isAdvancedByWorker(tc.status)),
    query,
  );
  return {
    tcs,
    loading: query.loading,
    refetch: query.refetch,
  };
}

export function useTC(id: string, options?: { skip?: boolean }) {
  const query = useQuery<{ getTCDetails: TCNode }>(GET_TC_QUERY, {
    variables: { id },
    skip: !id || options?.skip,
  });
  const status = query.data?.getTCDetails.status;
  usePollWhile(status !== undefined && isAdvancedByWorker(status), query);
  return query;
}

export type RequestTCInput = RequestTcInput;

export function useRequestTC() {
  return useMutation<{ requestTC: TCNode }, { input: RequestTCInput }>(REQUEST_TC_MUTATION, {
    update: evictTcLists,
  });
}

export type RequestDuplicateTCInput = RequestDuplicateTcInput;

export function useRequestDuplicateTC() {
  return useMutation<{ requestDuplicateTC: TCNode }, { input: RequestDuplicateTCInput }>(
    REQUEST_DUPLICATE_TC_MUTATION,
    { update: evictTcLists },
  );
}

// The mutations below return the whole TC, which updates the cached TC in place.
export function useApproveTC() {
  return useMutation<{ approveTC: TCNode }, { id: string }>(APPROVE_TC_MUTATION, {
    update: evictTcLists,
  });
}

export function useRejectTC() {
  return useMutation<{ rejectTC: TCNode }, { id: string; reason: string }>(REJECT_TC_MUTATION, {
    update: evictTcLists,
  });
}

const GENERATE_TC_PDF_MUTATION = gql`
  mutation GenerateTCPdf($id: ID!) {
    generateTCPdf(id: $id) {
      ${TC_FIELDS}
    }
  }
`;

/** Renders the PDF of an issued TC whose render at issue failed. */
export function useGenerateTCPdf() {
  return useMutation<{ generateTCPdf: TCNode }, { id: string }>(GENERATE_TC_PDF_MUTATION);
}

export function useIssueTC() {
  return useMutation<{ issueTC: TCNode }, { id: string }>(ISSUE_TC_MUTATION, {
    update: evictTcLists,
  });
}

// ─── TC department clearance ────────────────────────────────────────────────

/** The fields a decision changes. */
const CLEARED_TC_FIELDS = `
  id
  status
  clearances { ${CLEARANCE_FIELDS} }
`;

const RECORD_TC_CLEARANCE_MUTATION = gql`
  mutation RecordTcClearance($input: RecordTcClearanceInput!) {
    recordTcClearance(input: $input) {
      ${CLEARED_TC_FIELDS}
    }
  }
`;

const OVERRIDE_TC_CLEARANCE_MUTATION = gql`
  mutation OverrideTcClearance($input: OverrideTcClearanceInput!) {
    overrideTcClearance(input: $input) {
      ${CLEARED_TC_FIELDS}
    }
  }
`;

const TC_CLEARANCE_REQUESTS_QUERY = gql`
  query TcClearanceRequests($department: TcClearanceDepartment) {
    tcClearanceRequests(department: $department) {
      id
      studentProfileId
      studentFirstName
      studentLastName
      admissionNumber
      standardName
      sectionName
      reason
      requestedAt
      clearances { ${CLEARANCE_FIELDS} }
    }
  }
`;

/** A request waiting on the clearance desk; carries no TC data. */
export type TcClearanceRequestNode = TcClearanceRequestModel;

type ClearedTc = Pick<TCNode, 'id' | 'status' | 'clearances'>;

/**
 * A decided request may leave the desk, and the TC lists and page may show a new status. The
 * decision answer is not a TC (a department role may not read one), so the cached TC is dropped
 * and the screens showing it fetch it again.
 */
function evictAfterDecision(cache: ApolloCache, tcId: string) {
  cache.evict({ id: cache.identify({ __typename: 'TCModel', id: tcId }) });
  cache.evict({ id: 'ROOT_QUERY', fieldName: 'tcClearanceRequests' });
  evictTcLists(cache);
}

export function useTcClearanceRequests(options?: { skip?: boolean }) {
  const query = useQuery<{ tcClearanceRequests: TcClearanceRequestNode[] }>(
    TC_CLEARANCE_REQUESTS_QUERY,
    { notifyOnNetworkStatusChange: true, skip: options?.skip },
  );
  return {
    requests: query.data?.tcClearanceRequests ?? [],
    loading: query.loading,
    error: query.error,
    refetch: query.refetch,
  };
}

export function useRecordTcClearance() {
  return useMutation<
    { recordTcClearance: TcClearanceDecisionModel },
    { input: RecordTcClearanceInput }
  >(RECORD_TC_CLEARANCE_MUTATION, {
    update: (cache, _result, { variables }) => {
      if (variables) evictAfterDecision(cache, variables.input.tcId);
    },
  });
}

export function useOverrideTcClearance() {
  return useMutation<{ overrideTcClearance: ClearedTc }, { input: OverrideTcClearanceInput }>(
    OVERRIDE_TC_CLEARANCE_MUTATION,
    {
      update: (cache, _result, { variables }) => {
        if (variables) evictAfterDecision(cache, variables.input.tcId);
      },
    },
  );
}

// ─── Certificates ────────────────────────────────────────────────────────────

const CERTIFICATE_FIELDS = `
  id
  serialNumber
  status
  purpose
  templateId
  studentProfileId
  studentFirstName
  studentLastName
  studentAdmissionNumber
  staffProfileId
  certificateData
  pdf {
    id
  }
  approvals {
    roleId
    roleName
    decision
    decidedAt
    reason
  }
  awaitingCaller
  cancelReason
  createdAt
`;

const LIST_CERTIFICATES_QUERY = gql`
  query ListCertificates($filter: ListCertificateFilterInput) {
    listCertificates(filter: $filter) {
      ${CERTIFICATE_FIELDS}
    }
  }
`;

const GET_CERTIFICATE_QUERY = gql`
  query GetCertificate($id: ID!) {
    getCertificate(id: $id) {
      ${CERTIFICATE_FIELDS}
    }
  }
`;

const REQUEST_CERTIFICATE_MUTATION = gql`
  mutation RequestCertificate($input: RequestCertificateInput!) {
    requestCertificate(input: $input) {
      ${CERTIFICATE_FIELDS}
    }
  }
`;

const ISSUE_CERTIFICATE_MUTATION = gql`
  mutation IssueCertificate($id: ID!) {
    issueCertificate(id: $id) {
      ${CERTIFICATE_FIELDS}
    }
  }
`;

export type CertificateNode = CertificateModel;
export type CertificateListFilter = ListCertificateFilterInput;

export function useCertificates(filter?: CertificateListFilter) {
  const { data, loading, refetch } = useQuery<{ listCertificates: CertificateNode[] }>(
    LIST_CERTIFICATES_QUERY,
    {
      variables: { filter: filter ?? {} },
      notifyOnNetworkStatusChange: true,
    },
  );
  return {
    certificates: data?.listCertificates ?? [],
    loading,
    refetch,
  };
}

export function useCertificate(id: string) {
  return useQuery<{ getCertificate: CertificateNode }>(GET_CERTIFICATE_QUERY, {
    variables: { id },
    skip: !id,
  });
}

export type { PreviewCertificateInput, RequestCertificateInput };

export function useRequestCertificate() {
  return useMutation<{ requestCertificate: CertificateNode }, { input: RequestCertificateInput }>(
    REQUEST_CERTIFICATE_MUTATION,
    { refetchQueries: ['ListCertificates'] },
  );
}

const APPROVE_CERTIFICATE_MUTATION = gql`
  mutation ApproveCertificate($id: ID!) {
    approveCertificate(id: $id) {
      ${CERTIFICATE_FIELDS}
    }
  }
`;

const REJECT_CERTIFICATE_MUTATION = gql`
  mutation RejectCertificate($input: RejectCertificateInput!) {
    rejectCertificate(input: $input) {
      ${CERTIFICATE_FIELDS}
    }
  }
`;

export function useApproveCertificate() {
  return useMutation<{ approveCertificate: CertificateNode }, { id: string }>(
    APPROVE_CERTIFICATE_MUTATION,
    { refetchQueries: ['ListCertificates', 'GetCertificate'] },
  );
}

const CANCEL_CERTIFICATE_MUTATION = gql`
  mutation CancelCertificate($input: CancelCertificateInput!) {
    cancelCertificate(input: $input) {
      ${CERTIFICATE_FIELDS}
    }
  }
`;

export function useCancelCertificate() {
  return useMutation<
    { cancelCertificate: CertificateNode },
    { input: { id: string; reason: string } }
  >(CANCEL_CERTIFICATE_MUTATION, { refetchQueries: ['ListCertificates', 'GetCertificate'] });
}

export function useRejectCertificate() {
  return useMutation<
    { rejectCertificate: CertificateNode },
    { input: { id: string; reason: string } }
  >(REJECT_CERTIFICATE_MUTATION, { refetchQueries: ['ListCertificates', 'GetCertificate'] });
}

export function useIssueCertificate() {
  return useMutation<{ issueCertificate: CertificateNode }, { id: string }>(
    ISSUE_CERTIFICATE_MUTATION,
    { refetchQueries: ['ListCertificates', 'GetCertificate'] },
  );
}

// ─── Template field auto-populate + preview ─────────────────────────────────

const CERTIFICATE_TEMPLATES_QUERY = gql`
  query ListCertificateTemplates($filter: ListCertificateTemplatesFilterInput) {
    listCertificateTemplates(filter: $filter) {
      id
      name
      type
      isActive
    }
  }
`;

export type CertificateTemplateListNode = Pick<
  CertificateTemplateModel,
  'id' | 'name' | 'type' | 'isActive'
>;

/** The institute's active templates of one certificate type, for the issue dialog's picker. */
export function useCertificateTemplates(type: string) {
  return useQuery<{ listCertificateTemplates: CertificateTemplateListNode[] }>(
    CERTIFICATE_TEMPLATES_QUERY,
    { variables: { filter: { type } } },
  );
}

const PREVIEW_CERTIFICATE_QUERY = gql`
  query PreviewCertificate($input: PreviewCertificateInput!) {
    previewCertificate(input: $input) {
      html
      facts
      missingFacts
    }
  }
`;

export interface CertificatePreviewResult {
  html: string;
  facts: Record<string, string>;
  missingFacts: string[];
}

/**
 * The certificate as it would print for the chosen student and template: the HTML for the
 * preview, the Campilot facts the text uses (shown read-only in the dialog) and those missing.
 */
export function useCertificatePreview(input: PreviewCertificateInput | null) {
  return useQuery<
    { previewCertificate: CertificatePreviewResult },
    { input: PreviewCertificateInput }
  >(PREVIEW_CERTIFICATE_QUERY, {
    variables: { input: input ?? { templateId: '', studentProfileId: '' } },
    skip: !input,
    fetchPolicy: 'network-only',
  });
}

// ─── Lightweight student picker (shared across dialogs) ─────────────────────

const STUDENTS_PICKER_QUERY = gql`
  query StudentsForCertificatePicker($filter: StudentFilterInput) {
    listStudents(filter: $filter) {
      edges {
        node {
          id
          admissionNumber
          firstName
          lastName
          currentStandardName
          currentSectionName
        }
      }
    }
  }
`;

export type StudentPickerNode = StudentModel;

export function useStudentPicker(
  search: string,
  filter?: Pick<StudentFilterInput, 'academicStatus'>,
) {
  return useQuery<{
    listStudents: { edges: Array<{ node: StudentPickerNode }> };
  }>(STUDENTS_PICKER_QUERY, {
    variables: { filter: { first: 50, search: search || undefined, ...filter } },
  });
}

// ─── Academic years for TC request dialog ────────────────────────────────────

const ACADEMIC_YEARS_QUERY = gql`
  query AcademicYearsForCertificates {
    academicYears {
      id
      label
      isActive
    }
  }
`;

export type AcademicYearPickerNode = AcademicYearModel;

export function useAcademicYearsForCertificates() {
  return useQuery<{ academicYears: AcademicYearPickerNode[] }>(ACADEMIC_YEARS_QUERY);
}
