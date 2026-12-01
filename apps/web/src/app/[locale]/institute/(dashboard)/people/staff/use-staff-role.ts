import { gql, useMutation, useQuery } from '@roviq/graphql';
import type {
  AssignableStaffRolesQuery,
  AssignableStaffRolesQueryVariables,
  ChangeStaffRoleMutation,
  ChangeStaffRoleMutationVariables,
} from './use-staff-role.generated';

const ASSIGNABLE_STAFF_ROLES_QUERY = gql`
  query AssignableStaffRoles($staffProfileId: ID) {
    assignableStaffRoles(staffProfileId: $staffProfileId) {
      id
      name
      isDefault
    }
  }
`;

/**
 * The roles the signed-in member may give: a new staff member's, or one staff member's, where
 * an empty list means they may not change that member's role.
 */
export function useAssignableStaffRoles(staffProfileId?: string, options?: { skip?: boolean }) {
  const { data, loading, error, refetch } = useQuery<
    AssignableStaffRolesQuery,
    AssignableStaffRolesQueryVariables
  >(ASSIGNABLE_STAFF_ROLES_QUERY, {
    variables: { staffProfileId: staffProfileId ?? null },
    // What a member may give follows their own role, which can change at any time.
    fetchPolicy: 'cache-and-network',
    skip: options?.skip,
  });
  return { roles: data?.assignableStaffRoles ?? [], loading, error, refetch };
}

const CHANGE_STAFF_ROLE = gql`
  mutation ChangeStaffRole($staffProfileId: ID!, $roleId: ID!) {
    changeStaffRole(staffProfileId: $staffProfileId, roleId: $roleId) {
      id
      role {
        id
        name
        isDefault
      }
    }
  }
`;

export function useChangeStaffRole() {
  return useMutation<ChangeStaffRoleMutation, ChangeStaffRoleMutationVariables>(CHANGE_STAFF_ROLE, {
    refetchQueries: ['InstituteStaff', 'InstituteStaffMember'],
  });
}
