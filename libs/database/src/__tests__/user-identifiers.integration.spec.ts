/**
 * The database rules on `user_identifiers` (identity numbers an institute records), attempted as
 * each role: the institute boundary, what the institute role may change, that a number belongs to
 * a person of the institute, and that one Aadhaar or PAN names one person in an institute.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asInstitute, asReseller, become, expectRefused, inRolledBackTx } from './role-helpers';
import { TEST_POOLER_URL } from './test-helpers';

const SYSTEM = '00000000-0000-0000-0000-000000000000';
const ROVIQ_DIRECT = '00000000-0000-7000-a000-000000000011';
const DENIED = /permission denied/;
const PERSON_GUARD = /user_identifiers_person_guard/;

let pool: pg.Pool;

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_POOLER_URL, max: 2 });
});

afterAll(async () => {
  await pool.end();
});

interface Institute {
  tenantId: string;
  roleId: string;
  /** Two members. */
  first: string;
  second: string;
}

/** An institute of the Roviq Direct reseller with two members. Runs as `roviq_admin`. */
async function createInstitute(client: pg.PoolClient): Promise<Institute> {
  const tag = randomUUID().slice(0, 8);
  const one = async (text: string, params: unknown[]): Promise<string> =>
    (await client.query<{ id: string }>(text, params)).rows[0].id;
  const tenantId = await one(
    `INSERT INTO institutes (name, slug, reseller_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [JSON.stringify({ en: `Identifier ${tag}` }), `identifier-${tag}`, ROVIQ_DIRECT, SYSTEM],
  );
  const roleId = await one(
    `INSERT INTO roles (tenant_id, scope, name, abilities, created_by, updated_by)
     VALUES ($1, 'institute', $2, '[]', $3, $3) RETURNING id`,
    [tenantId, JSON.stringify({ en: `Identifier ${tag}` }), SYSTEM],
  );
  const member = async (label: string) => {
    const userId = await one(
      `INSERT INTO users (username, email, password_hash, origin_tenant_id, created_by, updated_by)
       VALUES ($1, $2, 'not-a-real-hash', $3, $4, $4) RETURNING id`,
      [`idn-${label}-${tag}`, `idn-${label}-${tag}@test.local`, tenantId, SYSTEM],
    );
    await join(client, { tenantId, roleId }, userId);
    return userId;
  };
  return { tenantId, roleId, first: await member('a'), second: await member('b') };
}

async function join(
  client: pg.PoolClient,
  institute: Pick<Institute, 'tenantId' | 'roleId'>,
  userId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO memberships (user_id, tenant_id, role_id, status, created_by, updated_by)
     VALUES ($1, $2, $3, 'ACTIVE', $4, $4)`,
    [userId, institute.tenantId, institute.roleId, SYSTEM],
  );
}

const APAAR = `INSERT INTO user_identifiers
    (tenant_id, user_id, type, value_plain, created_by, updated_by)
  VALUES ($1, $2, 'APAAR', $3, $4, $4) RETURNING id`;
const SEALED = `INSERT INTO user_identifiers
    (tenant_id, user_id, type, value_encrypted, value_hash, value_masked, created_by, updated_by)
  VALUES ($1, $2, $3, '\\x00', $4, 'XXXX-XXXX-2346', $5, $5) RETURNING id`;

const apaar = async (
  client: pg.PoolClient,
  tenantId: string,
  userId: string,
  value = '123456789012',
): Promise<string> =>
  (await client.query<{ id: string }>(APAAR, [tenantId, userId, value, SYSTEM])).rows[0].id;

describe('user_identifiers: the institute role', () => {
  it('should record, read, replace and remove a number of its own member', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      await asInstitute(client, own.tenantId);
      const id = await apaar(client, own.tenantId, own.first);
      const read = async () =>
        (await client.query('SELECT value_plain FROM user_identifiers_live WHERE id = $1', [id]))
          .rows;
      expect(await read()).toEqual([{ value_plain: '123456789012' }]);
      const replaced = await client.query(
        `UPDATE user_identifiers
            SET value_plain = '210987654321', is_verified = false, verified_at = NULL,
                verified_by = NULL, issuing_authority = 'MoE', version = version + 1,
                updated_at = now(), updated_by = $2
          WHERE id = $1`,
        [id, own.second],
      );
      expect(replaced.rowCount).toBe(1);
      expect(await read()).toEqual([{ value_plain: '210987654321' }]);
      const removed = await client.query(
        'UPDATE user_identifiers SET deleted_at = now(), deleted_by = $2 WHERE id = $1',
        [id, own.second],
      );
      expect(removed.rowCount).toBe(1);
      expect(await read()).toEqual([]);
    });
  });

  it("should neither read, change nor add to another institute's numbers of the same person", async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      // The person belongs to both institutes; the number is the other institute's.
      await join(client, own, other.first);
      const foreign = await apaar(client, other.tenantId, other.first);

      await asInstitute(client, own.tenantId);
      expect((await client.query('SELECT id FROM user_identifiers')).rows).toEqual([]);
      expect((await client.query('SELECT id FROM user_identifiers_live')).rows).toEqual([]);
      const changed = await client.query(
        "UPDATE user_identifiers SET value_plain = '000000000000' WHERE id = $1",
        [foreign],
      );
      expect(changed.rowCount).toBe(0);
      // The trigger answers first: the other institute's members are invisible here. The insert
      // policy alone is attempted in row-policies-refuse-foreign-rows.integration.spec.ts.
      await expectRefused(client, PERSON_GUARD, APAAR, [
        other.tenantId,
        other.second,
        '210987654321',
        SYSTEM,
      ]);
      // Its own number of that person is a row of its own.
      await apaar(client, own.tenantId, other.first);

      await become(client, 'roviq_admin');
      const rows = await client.query(
        'SELECT tenant_id, value_plain FROM user_identifiers WHERE user_id = $1',
        [other.first],
      );
      expect(new Set(rows.rows.map((row) => row.tenant_id))).toEqual(
        new Set([own.tenantId, other.tenantId]),
      );
      expect(rows.rows.map((row) => row.value_plain)).toEqual(['123456789012', '123456789012']);
    });
  });

  it('should refuse a number of a person who is not a member of the institute', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      await asInstitute(client, own.tenantId);
      const stranger = [own.tenantId, other.first, '123456789012', SYSTEM];
      await expectRefused(client, PERSON_GUARD, APAAR, stranger);
      // The rule holds for the platform too.
      await become(client, 'roviq_admin');
      await expectRefused(client, PERSON_GUARD, APAAR, stranger);
    });
  });

  it('should refuse moving a number to another person, type or institute, and rewriting its origin', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      await asInstitute(client, own.tenantId);
      const id = await apaar(client, own.tenantId, own.first);
      for (const [column, value] of Object.entries({
        user_id: `'${own.second}'`,
        type: "'PEN'",
        tenant_id: 'tenant_id',
        created_at: 'now()',
        created_by: 'updated_by',
        id: 'uuidv7()',
      })) {
        await expectRefused(
          client,
          DENIED,
          `UPDATE user_identifiers SET ${column} = ${value} WHERE id = $1`,
          [id],
        );
      }
      await expectRefused(
        client,
        DENIED,
        "UPDATE user_identifiers_live SET value_plain = '1' WHERE id = $1",
        [id],
      );
      await expectRefused(client, DENIED, 'DELETE FROM user_identifiers WHERE id = $1', [id]);
      await expectRefused(client, DENIED, 'DELETE FROM user_identifiers_live WHERE id = $1', [id]);
    });
  });
});

describe('user_identifiers: one number, one person, in one institute', () => {
  it.each([
    'AADHAAR',
    'PAN',
  ])('should refuse the same %s for two people of an institute', async (type) => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      const hash = 'a'.repeat(64);
      const first = (
        await client.query<{ id: string }>(SEALED, [own.tenantId, own.first, type, hash, SYSTEM])
      ).rows[0].id;
      await expectRefused(client, /uq_identifier_tenant_hash/, SEALED, [
        own.tenantId,
        own.second,
        type,
        hash,
        SYSTEM,
      ]);
      // Another institute is not told, and a removed number is free again.
      await client.query(SEALED, [other.tenantId, other.first, type, hash, SYSTEM]);
      await client.query('UPDATE user_identifiers SET deleted_at = now() WHERE id = $1', [first]);
      await client.query(SEALED, [own.tenantId, own.second, type, hash, SYSTEM]);
    });
  });

  it('should refuse a second live number of one type for a person', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const id = await apaar(client, own.tenantId, own.first);
      const again = [own.tenantId, own.first, '210987654321', SYSTEM];
      await expectRefused(client, /uq_identifier_user_type/, APAAR, again);
      await client.query('UPDATE user_identifiers SET deleted_at = now() WHERE id = $1', [id]);
      await client.query(APAAR, again);
    });
  });
});

describe('user_identifiers: the reseller and person roles', () => {
  it('should refuse every read and write', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const id = await apaar(client, own.tenantId, own.first);
      await asReseller(client, ROVIQ_DIRECT);
      await expectRefused(client, DENIED, 'SELECT id FROM user_identifiers');
      await expectRefused(client, DENIED, 'SELECT id FROM user_identifiers_live');
      await expectRefused(client, DENIED, APAAR, [own.tenantId, own.second, '1', SYSTEM]);
      await expectRefused(
        client,
        DENIED,
        'UPDATE user_identifiers SET deleted_at = now() WHERE id = $1',
        [id],
      );
      await become(client, 'roviq_admin');
      for (const role of ['roviq_reseller', 'roviq_user']) {
        const held = await client.query(
          `SELECT privilege FROM unnest(ARRAY['SELECT','INSERT','UPDATE']) AS privilege
            WHERE has_any_column_privilege($1, 'user_identifiers', privilege)
               OR has_any_column_privilege($1, 'user_identifiers_live', privilege)`,
          [role],
        );
        expect(held.rows).toEqual([]);
      }
    });
  });
});
