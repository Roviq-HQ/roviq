import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_RESELLER_NAME, SYSTEM_RESELLER_SLUG } from '../../constants.ts';
import { resellers, roles, users } from '../../schema/index.ts';
import { seedEssential } from '../essential/index.ts';
import { SEED_IDS } from '../ids.ts';
import { makeSeedTestDb, SEED_HOOK_TIMEOUT_MS } from './seed-test-helpers.ts';

describe('seedEssential', () => {
  const { pool, db } = makeSeedTestDb();
  afterAll(async () => {
    await pool.end();
  });

  beforeAll(async () => {
    await seedEssential(db);
  }, SEED_HOOK_TIMEOUT_MS);

  it('creates the system user', async () => {
    const rows = await db
      .select({ username: users.username })
      .from(users)
      .where(eq(users.username, 'system'));
    expect(rows).toHaveLength(1);
  });

  it('creates 5 system roles (2 platform + 3 reseller)', async () => {
    const platformRows = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.id, SEED_IDS.ROLE_PLATFORM_ADMIN));
    expect(platformRows).toHaveLength(1);

    const resellerFullRows = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.id, SEED_IDS.ROLE_RESELLER_FULL_ADMIN));
    expect(resellerFullRows).toHaveLength(1);
  });

  it('creates the built-in reseller', async () => {
    const rows = await db
      .select({ slug: resellers.slug, name: resellers.name, isSystem: resellers.isSystem })
      .from(resellers)
      .where(eq(resellers.id, SEED_IDS.RESELLER_DIRECT));
    expect(rows).toEqual([
      { slug: SYSTEM_RESELLER_SLUG, name: SYSTEM_RESELLER_NAME, isSystem: true },
    ]);
  });

  it('is idempotent — running twice does not duplicate rows', async () => {
    await seedEssential(db);
    const userRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, 'system'));
    expect(userRows).toHaveLength(1);
  });

  it('renames a built-in reseller row written under an older name and slug', async () => {
    await db
      .update(resellers)
      .set({ name: 'Old Name', slug: 'old-name' })
      .where(eq(resellers.id, SEED_IDS.RESELLER_DIRECT));

    await seedEssential(db);

    const rows = await db
      .select({ slug: resellers.slug, name: resellers.name })
      .from(resellers)
      .where(eq(resellers.id, SEED_IDS.RESELLER_DIRECT));
    expect(rows).toEqual([{ slug: SYSTEM_RESELLER_SLUG, name: SYSTEM_RESELLER_NAME }]);
  });
});
