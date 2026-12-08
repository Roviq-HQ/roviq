import type { DrizzleDB } from '../../providers.ts';
import { mkAdminCtx, withAdmin } from '../../tenant-db.ts';
import { refreshAllInstituteDefaultRoles } from './institute-roles.ts';
import { seedReseller } from './reseller.ts';
import { seedSystemRoles } from './system-roles.ts';
import { seedSystemUser } from './system-user.ts';

export async function seedEssential(db: DrizzleDB): Promise<void> {
  await withAdmin(db, mkAdminCtx('seeder:essential'), async (tx) => {
    await seedSystemUser(tx);
    await seedReseller(tx);
    await seedSystemRoles(tx);
    await refreshAllInstituteDefaultRoles(tx);
  });
}
