import { gql, useMutation, useQuery } from '@roviq/graphql';
import type { ClassTeacherModel } from '@roviq/graphql/generated';

const CLASS_TEACHER_OPTIONS = gql`
  query ClassTeacherOptions {
    classTeacherOptions {
      membershipId
      firstName
      lastName
    }
  }
`;

const ASSIGN_CLASS_TEACHER = gql`
  mutation AssignClassTeacher($sectionId: ID!, $classTeacherId: ID!) {
    assignClassTeacher(sectionId: $sectionId, classTeacherId: $classTeacherId) {
      id
      classTeacherId
      classTeacher {
        membershipId
        firstName
        lastName
      }
    }
  }
`;

const REMOVE_CLASS_TEACHER = gql`
  mutation RemoveClassTeacher($sectionId: ID!) {
    updateSection(id: $sectionId, input: { classTeacherId: null }) {
      id
      classTeacherId
      classTeacher {
        membershipId
        firstName
        lastName
      }
    }
  }
`;

export type ClassTeacher = Pick<ClassTeacherModel, 'membershipId' | 'firstName' | 'lastName'>;

/** The staff members who may be a class teacher; read when the picker opens. */
export function useClassTeacherOptions(open: boolean) {
  const { data, loading, error, refetch } = useQuery<{ classTeacherOptions: ClassTeacher[] }>(
    CLASS_TEACHER_OPTIONS,
    { skip: !open, fetchPolicy: 'cache-and-network' },
  );
  return { options: data?.classTeacherOptions ?? [], loading: loading && !data, error, refetch };
}

/** Sets a section's class teacher, or removes it with null. */
export function useSetClassTeacher() {
  const [assign, { loading: assigning }] = useMutation(ASSIGN_CLASS_TEACHER);
  const [remove, { loading: removing }] = useMutation(REMOVE_CLASS_TEACHER);
  return {
    setClassTeacher: (sectionId: string, classTeacherId: string | null) =>
      classTeacherId
        ? assign({ variables: { sectionId, classTeacherId } })
        : remove({ variables: { sectionId } }),
    loading: assigning || removing,
  };
}
