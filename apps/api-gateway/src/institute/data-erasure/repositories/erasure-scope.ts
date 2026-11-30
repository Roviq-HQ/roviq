import { caslToSqlWhere } from '@roviq/casl';
import type { AppAbility, AppAction } from '@roviq/common-types';
import { dataErasureRequestsLive } from '@roviq/database';
import type { SQL } from 'drizzle-orm';

/** True for the requests the ability's rules for `action` cover; undefined when unrestricted. */
export function erasureRequestInScope(ability: AppAbility, action: AppAction): SQL | undefined {
  return caslToSqlWhere(ability, action, 'DataErasureRequest', {
    id: dataErasureRequestsLive.id,
    tenantId: dataErasureRequestsLive.tenantId,
    studentProfileId: dataErasureRequestsLive.studentProfileId,
    requestedByMembershipId: dataErasureRequestsLive.requestedByMembershipId,
    status: dataErasureRequestsLive.status,
  });
}

/** Staff: their rule holds for every request of the institute. A guardian's is for their children. */
export function coversEveryRequest(ability: AppAbility, action: AppAction): boolean {
  return erasureRequestInScope(ability, action) === undefined;
}
