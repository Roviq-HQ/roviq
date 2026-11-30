import { gql } from '@roviq/graphql';

export const DATA_RETENTION = gql`
  query DataRetention {
    dataRetention {
      closedEnquiryMonths
      nonAdmittedApplicationDays
      erasedEnquiries
      erasedApplications
    }
  }
`;

export const DATA_RETENTION_PREVIEW = gql`
  query DataRetentionPreview($input: DataRetentionInput!) {
    dataRetentionPreview(input: $input) {
      enquiries
      applications
    }
  }
`;

export const UPDATE_DATA_RETENTION = gql`
  mutation UpdateDataRetention($input: DataRetentionInput!) {
    updateDataRetention(input: $input) {
      closedEnquiryMonths
      nonAdmittedApplicationDays
      erasedEnquiries
      erasedApplications
    }
  }
`;
