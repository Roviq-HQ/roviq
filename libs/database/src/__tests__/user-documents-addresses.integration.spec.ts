/**
 * The database rules on the documents and addresses an institute holds of a person
 * (`user_documents`, `user_document_files`, `user_addresses`), attempted as each role: the
 * institute boundary for a person of two institutes, what the institute role may change, that a
 * row names a person of the institute, and that a page stays with its institute's document and file.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asInstitute, asReseller, become, expectRefused, inRolledBackTx } from './role-helpers.ts';
import { TEST_POOLER_URL } from './test-helpers.ts';

const SYSTEM = '00000000-0000-0000-0000-000000000000';
const ROVIQ_DIRECT = '00000000-0000-7000-a000-000000000011';
const DENIED = /permission denied/;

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

async function insertId(client: pg.PoolClient, text: string, params: unknown[]): Promise<string> {
  return (await client.query<{ id: string }>(text, params)).rows[0].id;
}

/** An institute of the Roviq Direct reseller with two members. Runs as `roviq_admin`. */
async function createInstitute(client: pg.PoolClient): Promise<Institute> {
  const tag = randomUUID().slice(0, 8);
  const name = JSON.stringify({ en: `Records ${tag}` });
  const tenantId = await insertId(
    client,
    `INSERT INTO institutes (name, slug, reseller_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [name, `records-${tag}`, ROVIQ_DIRECT, SYSTEM],
  );
  const roleId = await insertId(
    client,
    `INSERT INTO roles (tenant_id, scope, name, abilities, created_by, updated_by)
     VALUES ($1, 'institute', $2, '[]', $3, $3) RETURNING id`,
    [tenantId, name, SYSTEM],
  );
  const member = async (label: string) => {
    const userId = await insertId(
      client,
      `INSERT INTO users (username, email, password_hash, origin_tenant_id, created_by, updated_by)
       VALUES ($1, $2, 'not-a-real-hash', $3, $4, $4) RETURNING id`,
      [`rec-${label}-${tag}`, `rec-${label}-${tag}@test.local`, tenantId, SYSTEM],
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

const DOCUMENT = `INSERT INTO user_documents (tenant_id, user_id, type, created_by, updated_by)
  VALUES ($1, $2, 'BIRTH_CERTIFICATE', $3, $3) RETURNING id`;
const PAGE = `INSERT INTO user_document_files
    (tenant_id, document_id, file_id, position, created_by, updated_by)
  VALUES ($1, $2, $3, 0, $4, $4) RETURNING id`;
const ADDRESS = `INSERT INTO user_addresses
    (tenant_id, user_id, type, line1, city, state, postal_code, created_by, updated_by)
  VALUES ($1, $2, 'CURRENT', '1 Test Street', 'Jaipur', 'Rajasthan', '302001', $3, $3) RETURNING id`;

const document = (client: pg.PoolClient, tenantId: string, userId: string) =>
  insertId(client, DOCUMENT, [tenantId, userId, SYSTEM]);
const page = (client: pg.PoolClient, tenantId: string, documentId: string, fileId: string) =>
  insertId(client, PAGE, [tenantId, documentId, fileId, SYSTEM]);
const address = (client: pg.PoolClient, tenantId: string, userId: string) =>
  insertId(client, ADDRESS, [tenantId, userId, SYSTEM]);
const file = (client: pg.PoolClient, tenantId: string | null, userId: string) =>
  insertId(
    client,
    `INSERT INTO files (tenant_id, subject_user_id, visibility, purpose, object_key,
       original_name, content_type, size_bytes, status, uploaded_by, created_by, updated_by)
     VALUES ($1, $2, 'PRIVATE', 'USER_DOCUMENT', $3, 'scan.pdf', 'application/pdf', 10, 'READY',
             $4, $4, $4) RETURNING id`,
    [tenantId, userId, `test/${randomUUID()}`, SYSTEM],
  );

/** A document with one page and an address, all of the institute. Runs as `roviq_admin`. */
async function recordsOf(client: pg.PoolClient, tenantId: string, userId: string) {
  const documentId = await document(client, tenantId, userId);
  const fileId = await file(client, tenantId, userId);
  return {
    documentId,
    fileId,
    pageId: await page(client, tenantId, documentId, fileId),
    addressId: await address(client, tenantId, userId),
  };
}

const TABLES = ['user_documents', 'user_document_files', 'user_addresses'] as const;

describe('documents and addresses: the institute role', () => {
  it('should record, read, verify and remove a document with its page of its own member', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const fileId = await file(client, own.tenantId, own.first);
      await asInstitute(client, own.tenantId);
      const documentId = await document(client, own.tenantId, own.first);
      const pageId = await page(client, own.tenantId, documentId, fileId);
      const read = async () =>
        (
          await client.query(
            `SELECT d.id AS document, p.id AS page
               FROM user_documents_live d
               JOIN user_document_files_live p ON p.document_id = d.id`,
          )
        ).rows;
      expect(await read()).toEqual([{ document: documentId, page: pageId }]);
      const verified = await client.query(
        `UPDATE user_documents
            SET description = 'Seen', reference_number = 'R-1', is_verified = true,
                verified_at = now(), verified_by = $2, rejection_reason = NULL,
                expiry_date = '2030-01-01', version = version + 1, updated_at = now(),
                updated_by = $2
          WHERE id = $1`,
        [documentId, own.second],
      );
      expect(verified.rowCount).toBe(1);
      for (const [table, id] of [
        ['user_document_files', pageId],
        ['user_documents', documentId],
      ]) {
        const removed = await client.query(
          `UPDATE ${table} SET deleted_at = now(), deleted_by = $2, version = version + 1,
             updated_at = now(), updated_by = $2 WHERE id = $1`,
          [id, own.second],
        );
        expect(removed.rowCount).toBe(1);
      }
      expect(await read()).toEqual([]);
    });
  });

  it("should neither read nor change another institute's rows of the same person", async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      // The person belongs to both institutes; the rows are the other institute's.
      await join(client, own, other.first);
      const foreign = await recordsOf(client, other.tenantId, other.first);

      await asInstitute(client, own.tenantId);
      for (const table of TABLES) {
        expect((await client.query(`SELECT id FROM ${table}`)).rows).toEqual([]);
        expect((await client.query(`SELECT id FROM ${table}_live`)).rows).toEqual([]);
      }
      expect((await client.query('SELECT id FROM files')).rows).toEqual([]);
      for (const [table, id] of [
        ['user_documents', foreign.documentId],
        ['user_document_files', foreign.pageId],
      ]) {
        const removed = await client.query(
          `UPDATE ${table} SET deleted_at = now(), deleted_by = $2 WHERE id = $1`,
          [id, own.first],
        );
        expect(removed.rowCount).toBe(0);
      }
      await expectRefused(
        client,
        DENIED,
        'UPDATE user_addresses SET deleted_at = now() WHERE id = $1',
        [foreign.addressId],
      );
      // Its own document of that person is a row of its own.
      await document(client, own.tenantId, other.first);

      await become(client, 'roviq_admin');
      const kept = await client.query(
        `SELECT (SELECT count(*)::int FROM user_documents_live WHERE id = $1) AS document,
                (SELECT count(*)::int FROM user_document_files_live WHERE id = $2) AS page,
                (SELECT count(*)::int FROM user_addresses_live WHERE id = $3) AS address,
                (SELECT count(*)::int FROM user_documents_live WHERE user_id = $4) AS documents`,
        [foreign.documentId, foreign.pageId, foreign.addressId, other.first],
      );
      expect(kept.rows).toEqual([{ document: 1, page: 1, address: 1, documents: 2 }]);
    });
  });

  it('should refuse a row of another institute', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      await join(client, own, other.first);
      const foreign = await recordsOf(client, other.tenantId, other.first);
      await asInstitute(client, own.tenantId);
      // The trigger answers first: a membership of the other institute is invisible here. The
      // insert policy alone is attempted in row-policies-refuse-foreign-rows.integration.spec.ts.
      await expectRefused(client, /user_documents_person_guard/, DOCUMENT, [
        other.tenantId,
        other.first,
        SYSTEM,
      ]);
      await expectRefused(client, /row-level security policy/, PAGE, [
        other.tenantId,
        foreign.documentId,
        foreign.fileId,
        SYSTEM,
      ]);
      // The institute role holds no write on addresses.
      await expectRefused(client, DENIED, ADDRESS, [own.tenantId, own.first, SYSTEM]);
    });
  });

  it("should refuse a page that names another institute's document or file", async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      await join(client, own, other.first);
      const foreign = await recordsOf(client, other.tenantId, other.first);
      const ownDocument = await document(client, own.tenantId, other.first);
      const ownFile = await file(client, own.tenantId, other.first);
      const foreignFile = await file(client, other.tenantId, other.first);
      // Both roles: the rules do not depend on row security.
      for (const enter of [
        () => asInstitute(client, own.tenantId),
        () => become(client, 'roviq_admin'),
      ]) {
        await enter();
        await expectRefused(client, /user_document_files_document_id_tenant_fkey/, PAGE, [
          own.tenantId,
          foreign.documentId,
          ownFile,
          SYSTEM,
        ]);
        await expectRefused(client, /user_document_files_file_id_tenant_or_none/, PAGE, [
          own.tenantId,
          ownDocument,
          foreignFile,
          SYSTEM,
        ]);
      }
      await page(client, own.tenantId, ownDocument, ownFile);
    });
  });

  it('should refuse a person who is not a member of the institute', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      const stranger = [own.tenantId, other.first, SYSTEM];
      await asInstitute(client, own.tenantId);
      await expectRefused(client, /user_documents_person_guard/, DOCUMENT, stranger);
      // The rule holds for the platform too.
      await become(client, 'roviq_admin');
      await expectRefused(client, /user_documents_person_guard/, DOCUMENT, stranger);
      await expectRefused(client, /user_addresses_person_guard/, ADDRESS, stranger);
    });
  });

  it('should refuse moving a row to a person or an institute where the person is no member', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const other = await createInstitute(client);
      const params = [own.tenantId, own.first, SYSTEM];
      for (const [table, insert] of [
        ['user_documents', DOCUMENT],
        ['user_addresses', ADDRESS],
      ] as const) {
        const { id } = (await client.query<{ id: string }>(insert, params)).rows[0];
        const guard = new RegExp(`${table}_person_guard`);
        await expectRefused(client, guard, `UPDATE ${table} SET user_id = $2 WHERE id = $1`, [
          id,
          other.first,
        ]);
        await expectRefused(client, guard, `UPDATE ${table} SET tenant_id = $2 WHERE id = $1`, [
          id,
          other.tenantId,
        ]);
        const moved = await client.query(`UPDATE ${table} SET user_id = $2 WHERE id = $1`, [
          id,
          own.second,
        ]);
        expect(moved.rowCount).toBe(1);
      }
    });
  });

  it('should accept a person whose membership has ended', async () => {
    await inRolledBackTx(pool, async (client) => {
      await become(client, 'roviq_admin');
      const own = await createInstitute(client);
      await client.query(
        'UPDATE memberships SET deleted_at = now(), deleted_by = $3 WHERE user_id = $1 AND tenant_id = $2',
        [own.first, own.tenantId, SYSTEM],
      );
      const params = [own.tenantId, own.first, SYSTEM];
      await asInstitute(client, own.tenantId);
      expect((await client.query(DOCUMENT, params)).rowCount).toBe(1);
      await become(client, 'roviq_admin');
      expect((await client.query(DOCUMENT, params)).rowCount).toBe(1);
      expect((await client.query(ADDRESS, params)).rowCount).toBe(1);
    });
  });

  it('should refuse moving a row, rewriting its origin and deleting it', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      const rows = await recordsOf(client, own.tenantId, own.first);
      await asInstitute(client, own.tenantId);
      const origin = { id: 'uuidv7()', created_at: 'now()', created_by: 'updated_by' };
      const closed: Record<(typeof TABLES)[number], Record<string, string>> = {
        user_documents: {
          ...origin,
          tenant_id: 'tenant_id',
          user_id: `'${own.second}'`,
          type: "'OTHER'",
        },
        user_document_files: {
          ...origin,
          tenant_id: 'tenant_id',
          document_id: 'document_id',
          file_id: 'file_id',
          position: '1',
        },
        user_addresses: { ...origin, tenant_id: 'tenant_id', line1: "'x'", deleted_at: 'now()' },
      };
      const ids = {
        user_documents: rows.documentId,
        user_document_files: rows.pageId,
        user_addresses: rows.addressId,
      };
      for (const table of TABLES) {
        for (const [column, value] of Object.entries(closed[table])) {
          await expectRefused(
            client,
            DENIED,
            `UPDATE ${table} SET ${column} = ${value} WHERE id = $1`,
            [ids[table]],
          );
        }
        await expectRefused(client, DENIED, `DELETE FROM ${table} WHERE id = $1`, [ids[table]]);
        await expectRefused(client, DENIED, `DELETE FROM ${table}_live WHERE id = $1`, [
          ids[table],
        ]);
        await expectRefused(
          client,
          DENIED,
          `UPDATE ${table}_live SET updated_at = now() WHERE id = $1`,
          [ids[table]],
        );
      }
      const read = await client.query('SELECT line1 FROM user_addresses_live WHERE id = $1', [
        rows.addressId,
      ]);
      expect(read.rows).toEqual([{ line1: '1 Test Street' }]);
    });
  });
});

describe('documents and addresses: the reseller and person roles', () => {
  it('should hold nothing on any of the tables and views', async () => {
    await inRolledBackTx(pool, async (client) => {
      const own = await createInstitute(client);
      await recordsOf(client, own.tenantId, own.first);
      await asReseller(client, ROVIQ_DIRECT);
      for (const table of TABLES) {
        await expectRefused(client, DENIED, `SELECT id FROM ${table}`);
        await expectRefused(client, DENIED, `SELECT id FROM ${table}_live`);
        await expectRefused(client, DENIED, `UPDATE ${table} SET deleted_at = now()`);
      }
      await expectRefused(client, DENIED, DOCUMENT, [own.tenantId, own.first, SYSTEM]);
      await become(client, 'roviq_admin');
      for (const role of ['roviq_reseller', 'roviq_user']) {
        const held = await client.query(
          `SELECT t || ' ' || privilege AS held
             FROM unnest($2::text[]) AS t, unnest(ARRAY['SELECT','INSERT','UPDATE']) AS privilege
            WHERE has_any_column_privilege($1, t, privilege)`,
          [role, TABLES.flatMap((table) => [table, `${table}_live`])],
        );
        expect(held.rows).toEqual([]);
      }
    });
  });
});
