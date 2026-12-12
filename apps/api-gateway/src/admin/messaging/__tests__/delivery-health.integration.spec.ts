/**
 * #689 against the real test database: what the admin Monitoring page reads about a sender's
 * deliveries (unconfirmed count, last failure, last delivery check per template category).
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createDrizzleDb,
  type DrizzleDB,
  messagingSenders,
  mkAdminCtx,
  notificationDeliveries,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import {
  cleanupTestInstitute,
  createTestInstitute,
  type TestInstitute,
} from '@roviq/testing/integration';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminMessagingDrizzleRepository } from '../repositories/admin-messaging.drizzle-repository.ts';

const CTX = 'test:delivery-health';
const by = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const NOW = new Date('2026-12-12T12:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

describe('sender delivery health (integration)', () => {
  let pool: pg.Pool;
  let superPool: pg.Pool;
  let db: DrizzleDB;
  let repo: AdminMessagingDrizzleRepository;
  const senderIds: string[] = [];
  /** An institute has one live sender, so each sender gets its own institute. */
  const institutes = new Map<string, TestInstitute>();

  async function addSender(): Promise<string> {
    const institute = await createTestInstitute(db);
    const [row] = await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .insert(messagingSenders)
        .values({
          ...by,
          scope: 'institute',
          tenantId: institute.tenantId,
          channel: 'WHATSAPP',
          provider: 'test',
          providerNumberId: `health-${randomUUID()}`,
          displayNumber: '+910000000000',
          dailyCap: 1000,
        })
        .returning({ id: messagingSenders.id }),
    );
    assert(row);
    senderIds.push(row.id);
    institutes.set(row.id, institute);
    return row.id;
  }

  async function addMessage(
    senderId: string,
    options: {
      type: 'DELIVERY_CANARY' | 'SIGN_IN_CODE' | 'ATTENDANCE_ABSENT';
      category: 'AUTHENTICATION' | 'UTILITY';
      sentMinutesAgo: number;
      report?: { status: 'DELIVERED' | 'READ' | 'FAILED'; minutesAgo: number; code?: string };
    },
  ): Promise<void> {
    const institute = institutes.get(senderId);
    assert(institute);
    const row = {
      scope: 'institute',
      tenantId: institute.tenantId,
      recipientUserId: institute.userId,
      type: options.type,
      channel: 'WHATSAPP' as const,
      provider: 'test',
      senderId,
      templateCategory: options.category,
      providerMessageId: `wamid.${randomUUID()}`,
    };
    await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx.insert(notificationDeliveries).values([
        { ...row, status: 'SENT' as const, createdAt: minutesAgo(options.sentMinutesAgo) },
        ...(options.report
          ? [
              {
                ...row,
                status: options.report.status,
                errorCode: options.report.code ?? null,
                createdAt: minutesAgo(options.report.minutesAgo),
              },
            ]
          : []),
      ]),
    );
  }

  const healthOf = async (senderId: string) =>
    (await repo.deliveryHealth(mkAdminCtx(CTX), senderIds, NOW)).find(
      (row) => row.senderId === senderId,
    );

  beforeAll(async () => {
    const superUrl =
      process.env.DATABASE_URL_TEST_MIGRATE ??
      'postgresql://roviq:roviq_dev@localhost:5434/roviq_test';
    pool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL_TEST ??
        'postgresql://roviq_pooler:roviq_pooler_dev@localhost:5434/roviq_test',
    });
    superPool = new pg.Pool({ connectionString: superUrl });
    db = createDrizzleDb(pool);
    repo = new AdminMessagingDrizzleRepository(db);
  });

  afterAll(async () => {
    await superPool?.query('DELETE FROM notification_deliveries WHERE sender_id = ANY($1)', [
      senderIds,
    ]);
    await superPool?.query('DELETE FROM messaging_senders WHERE id = ANY($1)', [senderIds]);
    for (const institute of institutes.values()) await cleanupTestInstitute(db, institute);
    await pool?.end();
    await superPool?.end();
  });

  it('should count what the provider never reported on, and keep the last failure with its code', async () => {
    const sender = await addSender();
    await addMessage(sender, {
      type: 'SIGN_IN_CODE',
      category: 'AUTHENTICATION',
      sentMinutesAgo: 5,
    });
    await addMessage(sender, {
      type: 'SIGN_IN_CODE',
      category: 'AUTHENTICATION',
      sentMinutesAgo: 1,
    });
    await addMessage(sender, {
      type: 'ATTENDANCE_ABSENT',
      category: 'UTILITY',
      sentMinutesAgo: 40,
    });
    await addMessage(sender, {
      type: 'ATTENDANCE_ABSENT',
      category: 'UTILITY',
      sentMinutesAgo: 50,
      report: { status: 'FAILED', minutesAgo: 49, code: 'WA_NOT_ON_WHATSAPP' },
    });
    await addMessage(sender, {
      type: 'ATTENDANCE_ABSENT',
      category: 'UTILITY',
      sentMinutesAgo: 30,
      report: { status: 'FAILED', minutesAgo: 29, code: 'WA_REJECTED_131049' },
    });

    expect(await healthOf(sender)).toEqual({
      senderId: sender,
      unconfirmedLast24h: 2,
      lastFailureCode: 'WA_REJECTED_131049',
      lastFailureAt: minutesAgo(29),
      canaryChecks: [],
    });
  });

  it('should give the last delivery check of each category with where it stands', async () => {
    const sender = await addSender();
    // An older delivered check of the code category, then a newer one with no report.
    await addMessage(sender, {
      type: 'DELIVERY_CANARY',
      category: 'AUTHENTICATION',
      sentMinutesAgo: 60,
      report: { status: 'DELIVERED', minutesAgo: 59 },
    });
    await addMessage(sender, {
      type: 'DELIVERY_CANARY',
      category: 'AUTHENTICATION',
      sentMinutesAgo: 10,
    });
    await addMessage(sender, {
      type: 'DELIVERY_CANARY',
      category: 'UTILITY',
      sentMinutesAgo: 10,
      report: { status: 'READ', minutesAgo: 9 },
    });

    const health = await healthOf(sender);

    expect(health?.canaryChecks).toEqual([
      {
        category: 'AUTHENTICATION',
        sentAt: minutesAgo(10),
        state: 'UNCONFIRMED',
        failureCode: null,
      },
      { category: 'UTILITY', sentAt: minutesAgo(10), state: 'DELIVERED', failureCode: null },
    ]);
    // The unconfirmed canary is a message like any other.
    expect(health?.unconfirmedLast24h).toBe(1);
  });

  it('should leave out a sender with nothing to show, and never mix two senders', async () => {
    const quiet = await addSender();
    const busy = await addSender();
    await addMessage(busy, { type: 'ATTENDANCE_ABSENT', category: 'UTILITY', sentMinutesAgo: 40 });

    expect(await healthOf(quiet)).toBeUndefined();
    expect((await healthOf(busy))?.unconfirmedLast24h).toBe(1);
  });
});
