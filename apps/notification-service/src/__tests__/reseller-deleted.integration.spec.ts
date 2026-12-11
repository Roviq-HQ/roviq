/**
 * ROV-294 against the real test database: the admins an event names are told, in the app and by
 * one flow, once per deletion, and only while they are active members of that institute.
 */
import { randomUUID } from 'node:crypto';
import {
  createDrizzleDb,
  type DrizzleDB,
  memberships,
  mkAdminCtx,
  notifications,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import type { JetStreamContext } from '@roviq/nats-jetstream';
import { TemporalClientService } from '@roviq/temporal';
import {
  cleanupTestInstitute,
  cleanupTestTeacher,
  createMock,
  createTestInstitute,
  createTestTeacher,
  type TestInstitute,
  type TestTeacher,
} from '@roviq/testing/integration';
import { and, eq, inArray } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelSender } from '../delivery/channel-sender.ts';
import { ResellerListener } from '../listeners/reseller.listener.ts';
import { NotificationConfigReadDrizzleRepository } from '../repositories/notification-config-read.drizzle-repository.ts';
import { NotificationWriteDrizzleRepository } from '../repositories/notification-write.drizzle-repository.ts';
import { RecipientReadDrizzleRepository } from '../repositories/recipient-read.drizzle-repository.ts';
import { NotificationDispatcher, RetryWait } from '../services/notification-dispatcher.service.ts';
import { RecipientResolver } from '../services/recipient-resolver.service.ts';

const CTX = 'test:reseller-deleted';

describe('notice of a deleted reseller (integration)', () => {
  let pool: pg.Pool;
  let superPool: pg.Pool;
  let db: DrizzleDB;
  let institute: TestInstitute;
  let foreign: TestInstitute;
  let listener: ResellerListener;
  let admins: [TestTeacher, TestTeacher];
  let foreignAdmin: TestTeacher;
  const people: TestTeacher[] = [];
  let sequence = 12_000;

  const startWorkflowOnce = vi.fn<TemporalClientService['startWorkflowOnce']>();

  async function person(tenantId: string): Promise<TestTeacher> {
    const created = await createTestTeacher(db, tenantId);
    people.push(created);
    return created;
  }

  const deletion = (who: TestTeacher[], change: Record<string, unknown> = {}) => ({
    tenantId: institute.tenantId,
    resellerId: randomUUID(),
    resellerName: 'Sunrise Partners',
    deletedAt: '2026-12-01T10:00:00.000Z',
    adminMembershipIds: who.map((p) => p.membershipId),
    ...change,
  });

  async function handle(event: ReturnType<typeof deletion>) {
    sequence += 1;
    await listener.handleDeleted(
      event,
      createMock<JetStreamContext>({
        getStream: vi.fn().mockReturnValue('NOTIFICATION'),
        getSequence: vi.fn().mockReturnValue({ stream: sequence, consumer: 1 }),
      }),
    );
  }

  async function stored(resellerId: string) {
    const rows = await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .select({
          userId: notifications.recipientUserId,
          tenantId: notifications.tenantId,
          scope: notifications.scope,
          flowId: notifications.flowId,
          title: notifications.title,
          body: notifications.body,
          data: notifications.data,
        })
        .from(notifications)
        .where(
          and(
            eq(notifications.type, 'RESELLER_DELETED'),
            inArray(
              notifications.recipientUserId,
              people.map((p) => p.userId),
            ),
          ),
        ),
    );
    return rows.filter((row) => row.data?.resellerId === resellerId);
  }

  beforeAll(async () => {
    pool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL_TEST ??
        'postgresql://roviq_pooler:roviq_pooler_dev@localhost:5434/roviq_test',
    });
    superPool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL_TEST_MIGRATE ??
        'postgresql://roviq:roviq_dev@localhost:5434/roviq_test',
    });
    db = createDrizzleDb(pool);
    institute = await createTestInstitute(db);
    foreign = await createTestInstitute(db);
    const recipients = new RecipientReadDrizzleRepository(db);
    listener = new ResellerListener(
      new NotificationDispatcher(
        new NotificationConfigReadDrizzleRepository(db),
        recipients,
        new NotificationWriteDrizzleRepository(db),
        createMock<ChannelSender>(),
        createMock<TemporalClientService>({ startWorkflowOnce }),
        createMock<EventBusService>({ emit: vi.fn() }),
        createMock<RetryWait>(),
      ),
      new RecipientResolver(recipients),
      recipients,
    );
    admins = [await person(institute.tenantId), await person(institute.tenantId)];
    foreignAdmin = await person(foreign.tenantId);
  });

  beforeEach(() => {
    startWorkflowOnce.mockReset().mockResolvedValue(true);
  });

  afterAll(async () => {
    if (!db) return;
    await superPool.query('DELETE FROM notifications WHERE recipient_user_id = ANY($1)', [
      people.map((p) => p.userId),
    ]);
    if (institute) await cleanupTestInstitute(db, institute);
    if (foreign) await cleanupTestInstitute(db, foreign);
    for (const p of people) await cleanupTestTeacher(db, p);
    await pool.end();
    await superPool.end();
  });

  it('tells every admin the event names, in the app and by one email flow', async () => {
    const event = deletion(admins);
    await handle(event);

    const rows = await stored(event.resellerId);
    expect(rows.map((row) => row.userId).sort()).toEqual(admins.map((a) => a.userId).sort());
    for (const row of rows) {
      expect(row).toMatchObject({
        tenantId: institute.tenantId,
        scope: 'institute',
        // One admin reading it does not end the flow for the others.
        flowId: null,
        data: { resellerId: event.resellerId, path: '/institute/billing' },
      });
      expect(row.title.en).toMatch(/^Test Institute .* is now managed directly by Campilot$/);
      expect(row.body.en).toContain('no longer with Sunrise Partners');
      expect(row.body.hi).toContain('Campilot सपोर्ट');
    }
    expect(startWorkflowOnce).toHaveBeenCalledTimes(1);
    expect(startWorkflowOnce.mock.calls[0]?.[1]).toMatchObject({
      args: [
        {
          critical: false,
          // No settings row: the defaults of the institute apply, push off.
          enabled: { EMAIL: true, PUSH: false },
          recipients: admins.map((a) => ({ userId: a.userId })),
        },
      ],
    });
  });

  it('tells nobody twice when the event comes again', async () => {
    const event = deletion(admins);
    await handle(event);
    await handle(event);

    expect(await stored(event.resellerId)).toHaveLength(2);
    const ids = startWorkflowOnce.mock.calls.map(([, options]) => options.workflowId);
    // The same id: the workflow server starts it once.
    expect(new Set(ids).size).toBe(1);
  });

  it('tells them again when the reseller is restored and deleted once more', async () => {
    const event = deletion([admins[0]]);
    await handle(event);
    await handle({ ...event, deletedAt: '2027-03-01T10:00:00.000Z' });

    expect(await stored(event.resellerId)).toHaveLength(2);
  });

  it('leaves out one who is suspended by then, and one of another institute', async () => {
    const left = await person(institute.tenantId);
    await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .update(memberships)
        .set({ status: 'SUSPENDED', updatedBy: SYSTEM_USER_ID })
        .where(eq(memberships.id, left.membershipId)),
    );
    const event = deletion([left, foreignAdmin, admins[0]]);
    await handle(event);

    expect((await stored(event.resellerId)).map((row) => row.userId)).toEqual([admins[0].userId]);
  });

  it('sends nothing when nobody is left to tell, or the institute is gone', async () => {
    const nobody = deletion([foreignAdmin]);
    await handle(nobody);
    const gone = deletion(admins, { tenantId: randomUUID() });
    await handle(gone);

    expect(await stored(nobody.resellerId)).toEqual([]);
    expect(await stored(gone.resellerId)).toEqual([]);
    expect(startWorkflowOnce).not.toHaveBeenCalled();
  });

  it('refuses an event without admins', async () => {
    await expect(handle(deletion([]))).rejects.toThrow();
  });
});
