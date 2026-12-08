/**
 * The database rules the retention job stands on: the bounds of the setting, and `closed_at`,
 * the moment a period counts from, which no role sets freely. Attempted as each role.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asInstitute, become, expectRefused, inRolledBackTx } from './role-helpers.ts';
import { TEST_POOLER_URL } from './test-helpers.ts';

const SYSTEM = '00000000-0000-0000-0000-000000000000';
const ROVIQ_DIRECT = '00000000-0000-7000-a000-000000000011';
const CHECK = /chk_institute_configs_data_retention/;

let pool: pg.Pool;

beforeAll(() => {
  pool = new pg.Pool({ connectionString: TEST_POOLER_URL, max: 2 });
});

afterAll(async () => {
  await pool.end();
});

/** An institute with an admission year and class. Runs as `roviq_admin`. */
async function createInstitute(client: pg.PoolClient) {
  const tag = randomUUID().slice(0, 8);
  const one = async (text: string, params: unknown[]): Promise<string> =>
    (await client.query<{ id: string }>(text, params)).rows[0].id;
  const tenantId = await one(
    `INSERT INTO institutes (name, slug, reseller_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [JSON.stringify({ en: `Retention ${tag}` }), `retention-${tag}`, ROVIQ_DIRECT, SYSTEM],
  );
  const yearId = await one(
    `INSERT INTO academic_years (tenant_id, label, start_date, end_date, created_by, updated_by)
     VALUES ($1, '2031-32', '2031-04-01', '2032-03-31', $2, $2) RETURNING id`,
    [tenantId, SYSTEM],
  );
  const standardId = await one(
    `INSERT INTO standards (tenant_id, academic_year_id, name, numeric_order, created_by, updated_by)
     VALUES ($1, $2, '{"en":"Class 1"}', 1, $3, $3) RETURNING id`,
    [tenantId, yearId, SYSTEM],
  );
  return { tenantId, yearId, standardId };
}

type Institute = Awaited<ReturnType<typeof createInstitute>>;

const inInstitute = (work: (client: pg.PoolClient, institute: Institute) => Promise<void>) =>
  inRolledBackTx(pool, async (client) => {
    await become(client, 'roviq_admin');
    const institute = await createInstitute(client);
    await asInstitute(client, institute.tenantId);
    await work(client, institute);
  });

const addEnquiry = async (
  client: pg.PoolClient,
  institute: Institute,
  status: string,
  closedAt: string | null = null,
): Promise<string> => {
  const res = await client.query<{ id: string }>(
    `INSERT INTO enquiries (tenant_id, student_name, class_requested, parent_name, parent_phone,
       status, closed_at, created_by, updated_by)
     VALUES ($1, 'A', 'Class 1', 'B', '9812345678', $2, $3::timestamptz, $4, $4) RETURNING id`,
    [institute.tenantId, status, closedAt, SYSTEM],
  );
  return res.rows[0].id;
};

const addApplication = async (
  client: pg.PoolClient,
  institute: Institute,
  status: string,
  closedAt: string | null = null,
): Promise<string> => {
  const res = await client.query<{ id: string }>(
    `INSERT INTO admission_applications (tenant_id, academic_year_id, standard_id, status,
       closed_at, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $6) RETURNING id`,
    [institute.tenantId, institute.yearId, institute.standardId, status, closedAt, SYSTEM],
  );
  return res.rows[0].id;
};

/** `closed_at` in relation to the transaction's clock: the time the trigger stamps. */
const closedAt = async (client: pg.PoolClient, table: string, id: string) => {
  const res = await client.query<{ closed: string | null; stamped_now: boolean | null }>(
    `SELECT closed_at::date::text AS closed, closed_at = now() AS stamped_now FROM ${table} WHERE id = $1`,
    [id],
  );
  return res.rows[0];
};

const NOW_STAMP = { closed: expect.any(String), stamped_now: true };
const OPEN = { closed: null, stamped_now: null };
const OLD = '2020-01-01T12:00:00Z';

describe('the setting', () => {
  const STORE = `INSERT INTO institute_configs (tenant_id, data_retention, created_by, updated_by)
    VALUES ($1, $2::jsonb, $3, $3)`;
  const params = (institute: Institute, value: string | null) => [
    institute.tenantId,
    value,
    SYSTEM,
  ];

  it.each([
    null,
    '{"closedEnquiryMonths": null, "nonAdmittedApplicationDays": null}',
    '{"closedEnquiryMonths": 6, "nonAdmittedApplicationDays": 90}',
    '{"closedEnquiryMonths": 120, "nonAdmittedApplicationDays": 3650}',
  ])('should store %s as the institute role', async (value) => {
    await inInstitute(async (client, institute) => {
      await expect(client.query(STORE, params(institute, value))).resolves.toMatchObject({
        rowCount: 1,
      });
    });
  });

  const REFUSED = [
    '{"closedEnquiryMonths": 5, "nonAdmittedApplicationDays": null}',
    '{"closedEnquiryMonths": 121, "nonAdmittedApplicationDays": null}',
    '{"closedEnquiryMonths": null, "nonAdmittedApplicationDays": 89}',
    '{"closedEnquiryMonths": null, "nonAdmittedApplicationDays": 3651}',
    '{"closedEnquiryMonths": -6, "nonAdmittedApplicationDays": null}',
    '{"closedEnquiryMonths": 6.5, "nonAdmittedApplicationDays": null}',
    '{"closedEnquiryMonths": "12", "nonAdmittedApplicationDays": null}',
    '{"closedEnquiryMonths": 999999999999, "nonAdmittedApplicationDays": null}',
    '{"closedEnquiryMonths": 12}',
    '{"closedEnquiryMonths": 12, "nonAdmittedApplicationDays": null, "attendanceYears": 5}',
    '{}',
    '[]',
    'null',
    '12',
  ];

  it.each(REFUSED)('should refuse %s as the institute role', async (value) => {
    await inInstitute(async (client, institute) => {
      await expectRefused(client, CHECK, STORE, params(institute, value));
    });
  });

  it('should refuse a period out of bounds as the platform role too', async () => {
    await inInstitute(async (client, institute) => {
      await become(client, 'roviq_admin');
      await expectRefused(client, CHECK, STORE, params(institute, REFUSED[0]));
    });
  });
});

describe.each([
  {
    table: 'enquiries',
    add: addEnquiry,
    open: ['NEW', 'OFFER_MADE', 'ENROLLED'],
    closed: ['LOST', 'DROPPED'],
  },
  {
    table: 'admission_applications',
    add: addApplication,
    open: ['SUBMITTED', 'OFFER_MADE', 'ENROLLED'],
    closed: ['REJECTED', 'WITHDRAWN', 'EXPIRED'],
  },
])('closed_at of $table', ({ table, add, open, closed }) => {
  const move = (client: pg.PoolClient, id: string, set: string) =>
    client.query(`UPDATE ${table} SET ${set} WHERE id = $1`, [id]);

  it.each(open)('should be empty for %s, whatever the statement says', async (status) => {
    await inInstitute(async (client, institute) => {
      const id = await add(client, institute, status, OLD);
      expect(await closedAt(client, table, id)).toEqual(OPEN);
      await move(client, id, `closed_at = '${OLD}'`);
      expect(await closedAt(client, table, id)).toEqual(OPEN);
    });
  });

  it.each(closed)('should be the moment the row became %s', async (status) => {
    await inInstitute(async (client, institute) => {
      const id = await add(client, institute, open[0]);
      await move(client, id, `status = '${status}', closed_at = '${OLD}'`);
      expect(await closedAt(client, table, id)).toEqual(NOW_STAMP);
    });
  });

  it('should keep its stamp while the row stays closed, whatever the statement says', async () => {
    await inInstitute(async (client, institute) => {
      const id = await add(client, institute, closed[0], OLD);
      await move(client, id, `closed_at = now(), status = '${closed[1]}'`);
      expect((await closedAt(client, table, id)).closed).toBe('2020-01-01');
      await move(client, id, 'closed_at = NULL');
      expect((await closedAt(client, table, id)).closed).toBe('2020-01-01');
    });
  });

  it('should go when the row is opened again', async () => {
    await inInstitute(async (client, institute) => {
      const id = await add(client, institute, closed[0], OLD);
      await move(client, id, `status = '${open[0]}'`);
      expect(await closedAt(client, table, id)).toEqual(OPEN);
    });
  });

  it('should never lie in the future, and be now when an import gives none', async () => {
    await inInstitute(async (client, institute) => {
      const future = await add(client, institute, closed[0], '2999-01-01T00:00:00Z');
      expect(await closedAt(client, table, future)).toEqual(NOW_STAMP);
      const none = await add(client, institute, closed[0]);
      expect(await closedAt(client, table, none)).toEqual(NOW_STAMP);
    });
  });

  it('should hold for the platform role', async () => {
    await inInstitute(async (client, institute) => {
      const id = await add(client, institute, closed[0]);
      await become(client, 'roviq_admin');
      await move(client, id, `closed_at = '${OLD}'`);
      expect(await closedAt(client, table, id)).toEqual(NOW_STAMP);
    });
  });
});

it('should not let a role call the trigger function', async () => {
  await inInstitute(async (client) => {
    await expectRefused(client, /permission denied/, 'SELECT public.stamp_closed_at()');
  });
});
