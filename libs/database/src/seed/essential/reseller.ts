// libs/database/src/seed/essential/reseller.ts
import { ResellerTier } from '@roviq/common-types';
import { SYSTEM_RESELLER_NAME, SYSTEM_RESELLER_SLUG, SYSTEM_USER_ID } from '../../constants.ts';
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
      name: SYSTEM_RESELLER_NAME,
      slug: SYSTEM_RESELLER_SLUG,
      isSystem: true,
      tier: ResellerTier.FULL_MANAGEMENT,
    })
    // The baseline migration inserts the row first; this brings an older row's name and slug up to date.
    .onConflictDoUpdate({
      target: resellers.id,
      set: { name: SYSTEM_RESELLER_NAME, slug: SYSTEM_RESELLER_SLUG, updatedAt: new Date() },
    });
}
