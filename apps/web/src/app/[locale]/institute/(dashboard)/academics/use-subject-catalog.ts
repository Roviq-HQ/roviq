import { gql, useMutation, useQuery } from '@roviq/graphql';
import type {
  ImportCatalogSubjectsMutation,
  ImportCatalogSubjectsMutationVariables,
  SubjectCatalogQuery,
  SubjectCatalogQueryVariables,
} from './use-subject-catalog.generated';

const SUBJECT_CATALOG = gql`
  query SubjectCatalog($standardId: ID!) {
    subjectCatalog(standardId: $standardId) {
      boards
      catalogBoards
      subjects {
        key
        board
        name
        boardCode
        type
        isMandatory
        theoryMarks
        practicalMarks
        internalMarks
        status
        existing {
          name
          type
          isMandatory
          theoryMarks
          practicalMarks
          internalMarks
        }
      }
    }
  }
`;

const IMPORT_CATALOG_SUBJECTS = gql`
  mutation ImportCatalogSubjects($input: ImportCatalogSubjectsInput!) {
    importCatalogSubjects(input: $input) {
      created {
        id
      }
      linked {
        id
      }
      alreadyInClass
    }
  }
`;

export type SubjectCatalog = SubjectCatalogQuery['subjectCatalog'];
export type CatalogSubject = SubjectCatalog['subjects'][number];

/** The catalog of the institute's boards for a class, read afresh each time it is opened. */
export function useSubjectCatalog(standardId: string) {
  const { data, loading, error, refetch } = useQuery<
    SubjectCatalogQuery,
    SubjectCatalogQueryVariables
  >(SUBJECT_CATALOG, { variables: { standardId }, fetchPolicy: 'network-only' });
  return { catalog: data?.subjectCatalog, loading, error, refetch };
}

export function useImportCatalogSubjects() {
  return useMutation<ImportCatalogSubjectsMutation, ImportCatalogSubjectsMutationVariables>(
    IMPORT_CATALOG_SUBJECTS,
    { refetchQueries: ['SubjectsByStandard'] },
  );
}
