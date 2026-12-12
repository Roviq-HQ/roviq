/**
 * #689 against the real test database: which WhatsApp messages count as taken by the provider
 * and never reported on, per sender and template category.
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
import { unconfirmedWindow } from '../delivery/whatsapp/unconfirmed-deliveries.ts';
import { DeliveryStatsDrizzleRepository } from '../repositories/delivery-stats.drizzle-repository.ts';

const CTX = 'test:unconfirmed-deliveries';
const by = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const NOW = new Date('2026-12-12T12:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

describe('unconfirmed WhatsApp deliveries (integration)', () => {
  let pool: pg.Pool;
  let superPool: pg.Pool;
  let db: DrizzleDB;
  let stats: DeliveryStatsDrizzleRepository;
  const senderIds: string[] = [];
  /** An institute has one live sender, so each sender gets its own institute. */
  const institutes = new Map<string, TestInstitute>();

  const instituteOf = (senderId: string): TestInstitute => {
    const institute = institutes.get(senderId);
    assert(institute);
    return institute;
  };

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
          providerNumberId: `unconfirmed-${randomUUID()}`,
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

  /** One message: its SENT row, and the report rows the provider sent later. */
  async function addMessage(
    senderId: string,
    options: {
      category: 'AUTHENTICATION' | 'UTILITY' | null;
      sentMinutesAgo: number;
      reports?: Array<'DELIVERED' | 'READ' | 'FAILED'>;
      channel?: 'WHATSAPP' | 'SMS';
      withoutMessageId?: boolean;
    },
  ): Promise<void> {
    const providerMessageId = options.withoutMessageId ? null : `wamid.${randomUUID()}`;
    const institute = instituteOf(senderId);
    const row = {
      scope: 'institute',
      tenantId: institute.tenantId,
      recipientUserId: institute.userId,
      type: options.category === 'AUTHENTICATION' ? 'SIGN_IN_CODE' : 'ATTENDANCE_ABSENT',
      channel: options.channel ?? ('WHATSAPP' as const),
      provider: 'test',
      senderId,
      templateCategory: options.category,
      providerMessageId,
    };
    await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx.insert(notificationDeliveries).values([
        { ...row, status: 'SENT' as const, createdAt: minutesAgo(options.sentMinutesAgo) },
        ...(options.reports ?? []).map((status) => ({
          ...row,
          status,
          errorCode: status === 'FAILED' ? 'WA_REJECTED_131049' : null,
          createdAt: minutesAgo(Math.max(options.sentMinutesAgo - 1, 0)),
        })),
      ]),
    );
  }

  const countsOf = async (senderId: string) =>
    (await stats.countUnconfirmedWhatsApp(unconfirmedWindow(NOW)))
      .filter((row) => row.senderId === senderId)
      .sort((a, b) => (a.category ?? '').localeCompare(b.category ?? ''));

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
    stats = new DeliveryStatsDrizzleRepository(db);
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

  it('should count a message with no report once it is older than its threshold, per category', async () => {
    const sender = await addSender();
    await addMessage(sender, { category: 'AUTHENTICATION', sentMinutesAgo: 3 });
    await addMessage(sender, { category: 'AUTHENTICATION', sentMinutesAgo: 30 });
    await addMessage(sender, { category: 'UTILITY', sentMinutesAgo: 16 });
    await addMessage(sender, { category: null, sentMinutesAgo: 60 });

    expect(await countsOf(sender)).toEqual([
      { senderId: sender, category: null, count: 1 },
      { senderId: sender, category: 'AUTHENTICATION', count: 2 },
      { senderId: sender, category: 'UTILITY', count: 1 },
    ]);
  });

  it('should leave out a message that is still within its threshold', async () => {
    const sender = await addSender();
    await addMessage(sender, { category: 'AUTHENTICATION', sentMinutesAgo: 1 });
    // A sign-in code would count after 2 minutes; an alert has 15.
    await addMessage(sender, { category: 'UTILITY', sentMinutesAgo: 10 });

    expect(await countsOf(sender)).toEqual([]);
  });

  it.each(['DELIVERED', 'READ', 'FAILED'] as const)(
    'should leave out a message the provider reported as %s',
    async (report) => {
      const sender = await addSender();
      await addMessage(sender, {
        category: 'AUTHENTICATION',
        sentMinutesAgo: 30,
        reports: [report],
      });

      expect(await countsOf(sender)).toEqual([]);
    },
  );

  it('should leave out messages older than 24 hours, other channels, and rows without a provider message id', async () => {
    const sender = await addSender();
    await addMessage(sender, { category: 'UTILITY', sentMinutesAgo: 25 * 60 });
    await addMessage(sender, { category: null, sentMinutesAgo: 60, channel: 'SMS' });
    await addMessage(sender, { category: 'UTILITY', sentMinutesAgo: 60, withoutMessageId: true });

    expect(await countsOf(sender)).toEqual([]);
  });

  it("should not let a report of another sender's message with the same id confirm this one", async () => {
    const sender = await addSender();
    const other = await addSender();
    const shared = `wamid.${randomUUID()}`;
    const row = (senderId: string) => ({
      senderId,
      scope: 'institute',
      tenantId: instituteOf(senderId).tenantId,
      recipientUserId: instituteOf(senderId).userId,
      type: 'ATTENDANCE_ABSENT',
      channel: 'WHATSAPP' as const,
      provider: 'test',
      templateCategory: 'UTILITY',
      providerMessageId: shared,
    });
    await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx.insert(notificationDeliveries).values([
        { ...row(sender), status: 'SENT' as const, createdAt: minutesAgo(30) },
        { ...row(other), status: 'SENT' as const, createdAt: minutesAgo(30) },
        { ...row(other), status: 'DELIVERED' as const, createdAt: minutesAgo(29) },
      ]),
    );

    expect(await countsOf(sender)).toEqual([{ senderId: sender, category: 'UTILITY', count: 1 }]);
    expect(await countsOf(other)).toEqual([]);
  });
});
