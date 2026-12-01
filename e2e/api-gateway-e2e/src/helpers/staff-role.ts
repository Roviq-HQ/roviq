import assert from 'node:assert';
import { gql } from './gql-client';

/** The id of a role the caller may give a staff member. */
export async function assignableRoleId(accessToken: string, roleName: string): Promise<string> {
  const res = await gql<{ assignableStaffRoles: { id: string; name: { en: string } }[] }>(
    `query { assignableStaffRoles { id name } }`,
    undefined,
    accessToken,
  );
  const role = res.data?.assignableStaffRoles.find(({ name }) => name.en === roleName);
  assert(role, `the caller cannot give the role "${roleName}"`);
  return role.id;
}
