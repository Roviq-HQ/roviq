import { gql, useMutation, useQuery } from '@roviq/graphql';
import type { SectionSubjectLinkModel } from '@roviq/graphql/generated';

const SECTION_SUBJECT_LINKS = gql`
  query SectionSubjectLinks($standardId: ID!) {
    sectionSubjectLinks(standardId: $standardId) {
      subjectId
      sectionId
    }
  }
`;

const ASSIGN_SUBJECT_TO_SECTION = gql`
  mutation AssignSubjectToSection($subjectId: ID!, $sectionId: ID!) {
    assignSubjectToSection(subjectId: $subjectId, sectionId: $sectionId) {
      id
    }
  }
`;

const REMOVE_SUBJECT_FROM_SECTION = gql`
  mutation RemoveSubjectFromSection($subjectId: ID!, $sectionId: ID!) {
    removeSubjectFromSection(subjectId: $subjectId, sectionId: $sectionId) {
      id
    }
  }
`;

export type SectionSubjectLink = Pick<SectionSubjectLinkModel, 'subjectId' | 'sectionId'>;

/** Which sections of a class each of its subjects is taught in. */
export function useSectionSubjectLinks(standardId: string) {
  const { data, loading, error, refetch } = useQuery<{
    sectionSubjectLinks: SectionSubjectLink[];
  }>(SECTION_SUBJECT_LINKS, { variables: { standardId } });
  return { links: data?.sectionSubjectLinks, loading, error, refetch };
}

/**
 * Saves the sections added to and removed from a subject, one request each, and reports each one
 * the server took. A failure stops the rest and is thrown; the links are read again either way.
 */
export function useSaveSubjectSections(refetchLinks: () => Promise<unknown>) {
  const [assign] = useMutation(ASSIGN_SUBJECT_TO_SECTION);
  const [remove] = useMutation(REMOVE_SUBJECT_FROM_SECTION);
  return async (
    subjectId: string,
    changes: { added: string[]; removed: string[] },
    onSaved: (sectionId: string, taught: boolean) => void,
  ) => {
    try {
      for (const sectionId of changes.added) {
        await assign({ variables: { subjectId, sectionId } });
        onSaved(sectionId, true);
      }
      for (const sectionId of changes.removed) {
        await remove({ variables: { subjectId, sectionId } });
        onSaved(sectionId, false);
      }
    } finally {
      // A failed reload shows as the links query's own error, never instead of the save's.
      await refetchLinks().catch(() => undefined);
    }
  };
}
