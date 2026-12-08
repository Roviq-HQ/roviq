import { SYSTEM_USER_ID } from '../../constants.ts';
import { refreshDefaultRoleAbilities } from '../../institute-default-roles.ts';
import type { DrizzleDB } from '../../providers.ts';

/** Runs on every deploy, so a changed default ability list reaches every institute. */
export async function refreshAllInstituteDefaultRoles(tx: DrizzleDB): Promise<void> {
  await refreshDefaultRoleAbilities(tx, SYSTEM_USER_ID);
}
