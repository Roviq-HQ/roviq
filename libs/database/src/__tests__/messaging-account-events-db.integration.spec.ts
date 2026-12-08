/**
 * What the database enforces on `messaging_account_events` and the columns beside it (ROV-334).
 * Each test assumes the role and attempts the read or write.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../seed/ids.ts';
import { asInstitute, asReseller, become, expectRefused, inRolledBackTx } from './role-helpers.ts';
import { TEST_POOLER_URL } from './test-helpers.ts';

const SYSTEM = '00000000-0000-0000-0000-000000000000';
const DENIED = /permission denied/;

let pool: pg.Pool;
const inTx = (fn: (client: pg.PoolClient) => Promise<void>) => inRolledBackTx(pool, fn);

async function insertSender(client: pg.PoolClient, tenantId: string, account: string) {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO messaging_senders
       (scope, tenant_id, channel, provider, provider_number_id, provider_account_id,
        display_number, daily_cap, created_by, updated_by)
     VALUES ('institute', $1, 'WHATSAPP', 'whatsapp_cloud', $2, $3, '+910000000000', 10, $4, $4)
     RETURNING id`,
    [tenantId, `evt-${randomUUID().slice(0, 12)}`, account, SYSTEM],
  );
  return rows[0].id;
}

/** An event about the account as a whole. */
const INSERT = `INSERT INTO messaging_account_events
    (provider_account_id, field, kind, event_key, about_number)
  VALUES ($1, 'account_update', 'ACCOUNT_DELETED', $2, false)`;

const visible = async (client: pg.PoolClient, accounts: string[]) =>
  (
    await client.query<{ account: string }>(
      `SELECT provider_account_id AS account FROM messaging_account_events
        WHERE provider_account_id = ANY($1) ORDER BY 1`,
      [accounts],
    )
  ).rows.map((r) => r.account);

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_POOLER_URL, max: 2 });
});

afterAll(async () => {
  await pool.end();
});

describe('messaging_account_events (ROV-334)', () => {
  it("lets an institute read its own sender's account only, and a reseller nothing", async () => {
    await inTx(async (client) => {
      const run = randomUUID().slice(0, 8);
      const accounts = [`acct-a-${run}`, `acct-b-${run}`];
      await insertSender(client, SEED_IDS.INSTITUTE_1, accounts[0]);
      const ofB = await insertSender(client, SEED_IDS.INSTITUTE_2, accounts[1]);
      for (const account of accounts) await client.query(INSERT, [account, run]);

      await asInstitute(client, SEED_IDS.INSTITUTE_1);
      expect(await visible(client, accounts)).toEqual([accounts[0]]);
      await asInstitute(client, SEED_IDS.INSTITUTE_2);
      expect(await visible(client, accounts)).toEqual([accounts[1]]);
      await asReseller(client, SEED_IDS.RESELLER_DIRECT);
      await expectRefused(client, DENIED, 'SELECT id FROM messaging_account_events');

      await become(client, 'roviq_admin');
      await client.query(
        'UPDATE messaging_senders SET deleted_at = now(), deleted_by = $2 WHERE id = $1',
        [ofB, SYSTEM],
      );
      await asInstitute(client, SEED_IDS.INSTITUTE_2);
      expect(await visible(client, accounts)).toEqual([]);
    });
  });

  it('lets two institutes on one account each read their own number and the account, both ways', async () => {
    await inTx(async (client) => {
      const account = `acct-s-${randomUUID().slice(0, 8)}`;
      const ofOne = await insertSender(client, SEED_IDS.INSTITUTE_1, account);
      const ofTwo = await insertSender(client, SEED_IDS.INSTITUTE_2, account);
      const add = (kind: string, aboutNumber: boolean, senderId: string | null) =>
        client.query(
          `INSERT INTO messaging_account_events
             (provider_account_id, field, kind, event_key, about_number, sender_id)
           VALUES ($1, 'security', $2, $2, $3, $4)`,
          [account, kind, aboutNumber, senderId],
        );
      await become(client, 'roviq_admin');
      await add('WHOLE', false, null);
      await add('ONE', true, ofOne);
      await add('TWO', true, ofTwo);
      await add('NO_SENDER_HERE', true, null);
      // A row that does not say whom it is about is read by no institute.
      await client.query(
        `INSERT INTO messaging_account_events (provider_account_id, field, kind, event_key)
         VALUES ($1, 'security', 'UNSAID', 'UNSAID')`,
        [account],
      );
      const kinds = async () =>
        (
          await client.query<{ kind: string }>(
            'SELECT kind FROM messaging_account_events WHERE provider_account_id = $1 ORDER BY kind',
            [account],
          )
        ).rows.map(({ kind }) => kind);

      expect(await kinds()).toEqual(['NO_SENDER_HERE', 'ONE', 'TWO', 'UNSAID', 'WHOLE']);
      await asInstitute(client, SEED_IDS.INSTITUTE_1);
      expect(await kinds()).toEqual(['ONE', 'WHOLE']);
      await asInstitute(client, SEED_IDS.INSTITUTE_2);
      expect(await kinds()).toEqual(['TWO', 'WHOLE']);
      await asReseller(client, SEED_IDS.RESELLER_DIRECT);
      await expectRefused(client, DENIED, 'SELECT id FROM messaging_account_events');
    });
  });

  it('names a sender only on an event about a number', async () => {
    await inTx(async (client) => {
      const account = `acct-n-${randomUUID().slice(0, 8)}`;
      const sender = await insertSender(client, SEED_IDS.INSTITUTE_1, account);
      await become(client, 'roviq_admin');
      await expectRefused(
        client,
        /chk_messaging_account_events_sender/,
        `INSERT INTO messaging_account_events
           (provider_account_id, field, kind, event_key, about_number, sender_id)
         VALUES ($1, 'security', 'x', 'x', false, $2)`,
        [account, sender],
      );
    });
  });

  it('is append-only: no role changes or deletes a row, and only the platform role adds one', async () => {
    await inTx(async (client) => {
      const account = `acct-${randomUUID().slice(0, 8)}`;
      await insertSender(client, SEED_IDS.INSTITUTE_1, account);

      await become(client, 'roviq_admin');
      await client.query(INSERT, [account, 'k1']);
      for (const statement of [
        `UPDATE messaging_account_events SET kind = 'x' WHERE provider_account_id = $1`,
        'DELETE FROM messaging_account_events WHERE provider_account_id = $1',
      ]) {
        await expectRefused(client, DENIED, statement, [account]);
      }
      await expectRefused(client, DENIED, 'TRUNCATE messaging_account_events');
      await asInstitute(client, SEED_IDS.INSTITUTE_1);
      await expectRefused(client, DENIED, INSERT, [account, 'k2']);
      await expectRefused(
        client,
        DENIED,
        `UPDATE messaging_account_events SET kind = 'x' WHERE provider_account_id = $1`,
        [account],
      );
    });
  });

  it('holds one row per event and account, and a known alert', async () => {
    await inTx(async (client) => {
      const account = `acct-${randomUUID().slice(0, 8)}`;
      await become(client, 'roviq_admin');
      await client.query(INSERT, [account, 'k1']);
      await expectRefused(client, /messaging_account_events_event_key/, INSERT, [account, 'k1']);
      await expectRefused(
        client,
        /chk_messaging_account_events_alert/,
        `INSERT INTO messaging_account_events (provider_account_id, field, kind, event_key, alert)
         VALUES ($1, 'security', 'x', 'k2', 'SOMETHING')`,
        [account],
      );
    });
  });

  it('an institute cannot raise what the provider allows its sender', async () => {
    await inTx(async (client) => {
      const id = await insertSender(client, SEED_IDS.INSTITUTE_1, 'acct-limit');
      await asInstitute(client, SEED_IDS.INSTITUTE_1);
      await expectRefused(
        client,
        DENIED,
        'UPDATE messaging_senders SET provider_daily_limit = 100000 WHERE id = $1',
        [id],
      );
      const { rows } = await client.query(
        'SELECT provider_daily_limit FROM messaging_senders_live WHERE id = $1',
        [id],
      );
      expect(rows).toEqual([{ provider_daily_limit: null }]);
    });
  });

  it.each([
    ['messaging_senders', 'chk_messaging_senders_provider_limit', 'provider_daily_limit = 0'],
  ])('%s refuses %s', async (table, constraint, change) => {
    await inTx(async (client) => {
      const id = await insertSender(client, SEED_IDS.INSTITUTE_1, 'acct-check');
      await expectRefused(
        client,
        new RegExp(constraint),
        `UPDATE ${table} SET ${change} WHERE id = $1`,
        [id],
      );
    });
  });

  it('an opt-out covers everything or marketing, nothing else', async () => {
    await inTx(async (client) => {
      const id = await insertSender(client, SEED_IDS.INSTITUTE_1, 'acct-opt');
      const insert = (scope: string) =>
        [
          `INSERT INTO messaging_opt_outs (sender_id, channel, recipient_phone, scope)
           VALUES ($1, 'WHATSAPP', '+910000000001', $2)`,
          [id, scope],
        ] as const;
      for (const scope of ['ALL', 'MARKETING']) {
        const [text, values] = insert(scope);
        await client.query(text, [...values]);
      }
      const [text, values] = insert('SOMETHING');
      await expectRefused(client, /chk_messaging_opt_outs_scope/, text, [...values]);
    });
  });
});
