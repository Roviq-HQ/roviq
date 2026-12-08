/**
 * Integration test: verify roviq_reseller has correct GRANTs on billing tables.
 *
 * These tables are managed by resellers via withReseller() which sets
 * SET LOCAL ROLE roviq_reseller. Without proper GRANTs, all write
 * operations fail with "permission denied for table X".
 *
 * Bug: plans, subscriptions, invoices, payments only had SELECT for
 * roviq_reseller — broke create plan, assign subscription, record payment.
 * Fix: migration 20260405093000_fix-reseller-billing-grants
 */

import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { TEST_SUPERUSER_URL } from './test-helpers.ts';

const DATABASE_URL = TEST_SUPERUSER_URL;

describe('reseller billing GRANTs', () => {
  /**
   * Helper: query the information_schema to check what privileges
   * roviq_reseller has on a given table.
   */
  async function getResellerGrants(tableName: string): Promise<string[]> {
    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    try {
      const result = await client.query(
        `SELECT privilege_type FROM information_schema.table_privileges
         WHERE grantee = 'roviq_reseller' AND table_name = $1
         ORDER BY privilege_type`,
        [tableName],
      );
      return result.rows.map((r: { privilege_type: string }) => r.privilege_type);
    } finally {
      await client.end();
    }
  }

  it('plans: reseller has INSERT, UPDATE, SELECT and no DELETE (no policy lets it delete one)', async () => {
    const grants = await getResellerGrants('plans');
    expect(grants).toEqual(['INSERT', 'SELECT', 'UPDATE']);
  });

  it('subscriptions: reseller has INSERT and SELECT, and UPDATE only on the columns it writes', async () => {
    expect(await getResellerGrants('subscriptions')).toEqual(['INSERT', 'SELECT']);

    const client = new pg.Client({ connectionString: DATABASE_URL });
    await client.connect();
    try {
      const result = await client.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.column_privileges
         WHERE grantee = 'roviq_reseller' AND table_name = 'subscriptions'
           AND privilege_type = 'UPDATE'
         ORDER BY column_name`,
      );
      expect(result.rows.map((r) => r.column_name)).toEqual([
        'cancel_reason',
        'cancelled_at',
        'metadata',
        'pause_reason',
        'paused_at',
        'plan_id',
        'status',
        'updated_at',
        'updated_by',
      ]);
    } finally {
      await client.end();
    }
  });

  it('invoices: reseller has INSERT, UPDATE, SELECT', async () => {
    const grants = await getResellerGrants('invoices');
    expect(grants).toContain('SELECT');
    expect(grants).toContain('INSERT');
    expect(grants).toContain('UPDATE');
  });

  it('payments: reseller has INSERT, UPDATE, SELECT', async () => {
    const grants = await getResellerGrants('payments');
    expect(grants).toContain('SELECT');
    expect(grants).toContain('INSERT');
    expect(grants).toContain('UPDATE');
  });

  it('payment_gateway_configs: reseller has full CRUD', async () => {
    const grants = await getResellerGrants('payment_gateway_configs');
    expect(grants).toContain('SELECT');
    expect(grants).toContain('INSERT');
    expect(grants).toContain('UPDATE');
    expect(grants).toContain('DELETE');
  });
});
