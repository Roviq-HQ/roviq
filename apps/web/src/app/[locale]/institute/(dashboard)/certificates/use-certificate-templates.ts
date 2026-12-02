import { gql, useMutation, useQuery } from '@roviq/graphql';
import type {
  CertificateTemplateDetailsModel,
  CreateCertificateTemplateInput,
  UpdateCertificateTemplateInput,
} from '@roviq/graphql/generated';
import type { CertificateTemplateListNode } from './use-certificates';

const TEMPLATE_DETAILS_FIELDS = `
  id
  type
  name
  isActive
  templateContent
  fields {
    key
    label
    required
  }
  approvalChain {
    roleId
    roleName
  }
  version
  updatedAt
`;

const ALL_TEMPLATES_QUERY = gql`
  query CertificateTemplatesForEditor {
    listCertificateTemplates(filter: { includeInactive: true }) {
      id
      name
      type
      isActive
    }
  }
`;

const TEMPLATE_QUERY = gql`
  query CertificateTemplate($id: ID!) {
    certificateTemplate(id: $id) {
      ${TEMPLATE_DETAILS_FIELDS}
    }
  }
`;

const CREATE_TEMPLATE_MUTATION = gql`
  mutation CreateCertificateTemplate($input: CreateCertificateTemplateInput!) {
    createCertificateTemplate(input: $input) {
      ${TEMPLATE_DETAILS_FIELDS}
    }
  }
`;

const UPDATE_TEMPLATE_MUTATION = gql`
  mutation UpdateCertificateTemplate($input: UpdateCertificateTemplateInput!) {
    updateCertificateTemplate(input: $input) {
      ${TEMPLATE_DETAILS_FIELDS}
    }
  }
`;

const ACTIVATE_TEMPLATE_MUTATION = gql`
  mutation ActivateCertificateTemplate($input: CertificateTemplateVersionInput!) {
    activateCertificateTemplate(input: $input) {
      ${TEMPLATE_DETAILS_FIELDS}
    }
  }
`;

const DEACTIVATE_TEMPLATE_MUTATION = gql`
  mutation DeactivateCertificateTemplate($input: CertificateTemplateVersionInput!) {
    deactivateCertificateTemplate(input: $input) {
      ${TEMPLATE_DETAILS_FIELDS}
    }
  }
`;

const APPROVER_ROLES_QUERY = gql`
  query CertificateApproverRoles {
    instituteRoles {
      id
      name
    }
  }
`;

export type CertificateTemplateDetails = CertificateTemplateDetailsModel;

/** Every template of the institute, deactivated ones too, for the template list. */
export function useAllCertificateTemplates() {
  return useQuery<{ listCertificateTemplates: CertificateTemplateListNode[] }>(ALL_TEMPLATES_QUERY);
}

export function useCertificateTemplate(id: string | null) {
  return useQuery<{ certificateTemplate: CertificateTemplateDetails }>(TEMPLATE_QUERY, {
    variables: { id: id ?? '' },
    skip: !id,
  });
}

const REFETCH = ['CertificateTemplatesForEditor', 'ListCertificateTemplates'];

export function useCreateCertificateTemplate() {
  return useMutation<
    { createCertificateTemplate: CertificateTemplateDetails },
    { input: CreateCertificateTemplateInput }
  >(CREATE_TEMPLATE_MUTATION, { refetchQueries: REFETCH });
}

export function useUpdateCertificateTemplate() {
  return useMutation<
    { updateCertificateTemplate: CertificateTemplateDetails },
    { input: UpdateCertificateTemplateInput }
  >(UPDATE_TEMPLATE_MUTATION, { refetchQueries: REFETCH });
}

export function useSetCertificateTemplateActive() {
  const [activate, activating] = useMutation<
    { activateCertificateTemplate: CertificateTemplateDetails },
    { input: { id: string; version: number } }
  >(ACTIVATE_TEMPLATE_MUTATION, { refetchQueries: REFETCH });
  const [deactivate, deactivating] = useMutation<
    { deactivateCertificateTemplate: CertificateTemplateDetails },
    { input: { id: string; version: number } }
  >(DEACTIVATE_TEMPLATE_MUTATION, { refetchQueries: REFETCH });
  return {
    setActive: (input: { id: string; version: number }, active: boolean) =>
      active ? activate({ variables: { input } }) : deactivate({ variables: { input } }),
    loading: activating.loading || deactivating.loading,
  };
}

/** The institute's roles, for the approval chain picker. */
export function useApproverRoles() {
  return useQuery<{ instituteRoles: Array<{ id: string; name: Record<string, string> }> }>(
    APPROVER_ROLES_QUERY,
  );
}
