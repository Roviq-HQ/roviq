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
  query CertificateTemplatesForEditing {
    certificateTemplatesForEditing {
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

const EDITABLE_TEMPLATE_QUERY = gql`
  query CertificateTemplateForEditing($id: ID!) {
    certificateTemplateForEditing(id: $id) {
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
    certificateApproverRoles {
      id
      name
    }
  }
`;

export type CertificateTemplateDetails = CertificateTemplateDetailsModel;

/** Every template of the institute, deactivated ones too, for the template list. */
export function useAllCertificateTemplates() {
  return useQuery<{ certificateTemplatesForEditing: CertificateTemplateListNode[] }>(
    ALL_TEMPLATES_QUERY,
  );
}

/** A template as the editor reads it (`read CertificateTemplate`). */
export function useEditableCertificateTemplate(id: string | null) {
  return useQuery<{ certificateTemplateForEditing: CertificateTemplateDetails }>(
    EDITABLE_TEMPLATE_QUERY,
    { variables: { id: id ?? '' }, skip: !id },
  );
}

/** A template as the issue dialog reads it (`read Certificate`). */
export function useCertificateTemplate(id: string | null) {
  return useQuery<{ certificateTemplate: CertificateTemplateDetails }>(TEMPLATE_QUERY, {
    variables: { id: id ?? '' },
    skip: !id,
  });
}

const REFETCH = ['CertificateTemplatesForEditing', 'ListCertificateTemplates'];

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

/** The institute's roles an approval chain may name. */
export function useApproverRoles() {
  return useQuery<{
    certificateApproverRoles: Array<{ id: string; name: Record<string, string> }>;
  }>(APPROVER_ROLES_QUERY);
}
