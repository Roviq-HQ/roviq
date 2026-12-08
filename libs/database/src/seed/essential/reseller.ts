// libs/database/src/seed/essential/reseller.ts
import { ResellerTier } from '@roviq/common-types';
import { SYSTEM_USER_ID } from '../../constants.ts';
import type { DrizzleDB } from '../../providers.ts';
import { resellers } from '../../schema/index.ts';
import { SEED_IDS } from '../ids.ts';

export async function seedReseller(tx: DrizzleDB): Promise<void> {
  await tx
    .insert(resellers)
    .values({
      createdBy: SYSTEM_USER_ID,
      updatedBy: SYSTEM_USER_ID,
      id: SEED_IDS.RESELLER_DIRECT,
      name: 'Roviq Direct',
      slug: 'roviq-direct',
      isSystem: true,
      tier: ResellerTier.FULL_MANAGEMENT,
    })
    .onConflictDoUpdate({ target: resellers.slug, set: { updatedAt: new Date() } });
}
