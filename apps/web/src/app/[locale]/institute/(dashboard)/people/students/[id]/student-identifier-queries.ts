import { gql } from '@roviq/graphql';
import type { StudentIdentifiersQuery } from './student-identifier-queries.generated';

export const STUDENT_IDENTIFIERS = gql`
  query StudentIdentifiers($studentProfileId: ID!) {
    listStudentIdentifiers(studentProfileId: $studentProfileId) {
      id
      type
      displayValue
      issuingAuthority
      updatedAt
    }
  }
`;

export const SET_STUDENT_IDENTIFIER = gql`
  mutation SetStudentIdentifier($input: SetStudentIdentifierInput!) {
    setStudentIdentifier(input: $input) {
      id
      type
      displayValue
      issuingAuthority
      updatedAt
    }
  }
`;

export const REMOVE_STUDENT_IDENTIFIER = gql`
  mutation RemoveStudentIdentifier($studentProfileId: ID!, $type: UserIdentifierType!) {
    removeStudentIdentifier(studentProfileId: $studentProfileId, type: $type)
  }
`;

export type StudentIdentifier = StudentIdentifiersQuery['listStudentIdentifiers'][number];
