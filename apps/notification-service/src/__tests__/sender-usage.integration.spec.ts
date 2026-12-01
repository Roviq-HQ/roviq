/**
 * ROV-331 against the real test database: each level of a sender's daily limit, and of one
 * institute's share of the platform's sender, is recorded and reported once a day, to the
 * platform users who manage senders.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AbilityRule } from '@roviq/common-types';
import {
  createDrizzleDb,
  type DrizzleDB,
  institutes,
  memberships,
  messagingSenders,
  mkAdminCtx,
  notificationDeliveries,
  notifications,
  platformMemberships,
  roles,
  SYSTEM_USER_ID,
  users,
  withAdmin,
} from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { eventPayloadSchemas, type JetStreamContext } from '@roviq/nats-jetstream';
import { TemporalClientService } from '@roviq/temporal';
import {
  cleanupTestInstitute,
  cleanupTestTeacher,
  createMock,
  createTestInstitute,
  createTestTeacher,
  holdPlatformSenderLock,
  PLATFORM_SENDER_LOCK_WAIT_MS,
  type TestInstitute,
  type TestTeacher,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ChannelSender } from '../delivery/channel-sender';
import { SenderUsageAlerts } from '../delivery/whatsapp/sender-usage-alerts';
import { Clock } from '../delivery/whatsapp/whatsapp-route';
import { MessagingSenderListener } from '../listeners/messaging-sender.listener';
import { NotificationConfigReadDrizzleRepository } from '../repositories/notification-config-read.drizzle-repository';
import { NotificationWriteDrizzleRepository } from '../repositories/notification-write.drizzle-repository';
import { RecipientReadDrizzleRepository } from '../repositories/recipient-read.drizzle-repository';
import { SenderUsageDrizzleRepository } from '../repositories/sender-usage.drizzle-repository';
import { NotificationDispatcher, RetryWait } from '../services/notification-dispatcher.service';
import type { FlowWorkflowInput } from '../workflows/notification-workflow.types';

const CTX = 'test:sender-usage';
const by = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const PATTERN = 'NOTIFICATION.messaging_sender.usage_reached';

interface UsageEvent {
  senderId: string;
  instituteId: string | null;
  day: string;
  threshold: number;
  sent: number;
  cap: number;
  tenantId: null;
}

describe('sender usage alerts (integration)', () => {
  let pool: pg.Pool;
  let superPool: pg.Pool;
  let db: DrizzleDB;
  let releaseLock: (() => Promise<void>) | null = null;
  let instituteA: TestInstitute;
  let instituteB: TestInstitute;
  let recipient: TestTeacher;
  let usage: SenderUsageDrizzleRepository;
  const senderIds: string[] = [];
  let seq = 0;

  /** The clock both the count window and the alert day are read from. */
  const clock = new (class extends Clock {
    shiftMs = 0;
    override now() {
      return new Date(Date.now() + this.shiftMs);
    }
  })();

  function newAlerts() {
    const events: UsageEvent[] = [];
    const eventBus = createMock<EventBusService>({
      emit: vi.fn((pattern: string, payload: UsageEvent) => {
        expect(pattern).toBe(PATTERN);
        events.push(eventPayloadSchemas[PATTERN].parse(payload));
      }),
    });
    return { events, alerts: new SenderUsageAlerts(usage, clock, eventBus) };
  }

  async function addSender(options: {
    scope: 'institute' | 'platform';
    tenantId?: string;
    dailyCap: number;
    instituteDailyCap?: number;
  }): Promise<string> {
    seq += 1;
    const [row] = await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .insert(messagingSenders)
        .values({
          ...by,
          scope: options.scope,
          tenantId: options.tenantId ?? null,
          channel: 'WHATSAPP',
          provider: 'test',
          providerNumberId: `usage-${randomUUID()}-${seq}`,
          displayNumber: '+910000000000',
          dailyCap: options.dailyCap,
          instituteDailyCap: options.instituteDailyCap ?? null,
        })
        .returning({ id: messagingSenders.id }),
    );
    assert(row);
    senderIds.push(row.id);
    return row.id;
  }

  async function addSent(senderId: string, tenantId: string, count = 1, createdAt = clock.now()) {
    await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx.insert(notificationDeliveries).values(
        Array.from({ length: count }, () => ({
          scope: 'institute',
          tenantId,
          recipientUserId: recipient.userId,
          type: 'ATTENDANCE_ABSENT',
          channel: 'WHATSAPP' as const,
          provider: 'test',
          status: 'SENT' as const,
          senderId,
          createdAt,
        })),
      ),
    );
  }

  async function recorded(senderId: string) {
    const { rows } = await superPool.query<{ institute_id: string | null; threshold: number }>(
      `SELECT institute_id, threshold FROM messaging_sender_usage_alerts
        WHERE sender_id = $1 ORDER BY institute_id NULLS FIRST, day, threshold`,
      [senderId],
    );
    return rows;
  }

  beforeAll(async () => {
    const superUrl =
      process.env.DATABASE_URL_TEST_MIGRATE ??
      'postgresql://roviq:roviq_dev@localhost:5434/roviq_test';
    releaseLock = await holdPlatformSenderLock(superUrl);
    pool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL_TEST ??
        'postgresql://roviq_pooler:roviq_pooler_dev@localhost:5434/roviq_test',
    });
    superPool = new pg.Pool({ connectionString: superUrl });
    db = createDrizzleDb(pool);
    usage = new SenderUsageDrizzleRepository(db);
    instituteA = await createTestInstitute(db);
    instituteB = await createTestInstitute(db);
    recipient = await createTestTeacher(db, instituteA.tenantId);
  }, PLATFORM_SENDER_LOCK_WAIT_MS);

  afterEach(async () => {
    clock.shiftMs = 0;
    await superPool.query(
      `DELETE FROM notifications WHERE type = 'MESSAGING_SENDER_USAGE' AND data->>'senderId' = ANY($1)`,
      [senderIds],
    );
    for (const table of ['messaging_sender_usage_alerts', 'notification_deliveries']) {
      await superPool.query(`DELETE FROM ${table} WHERE sender_id = ANY($1)`, [senderIds]);
    }
    await superPool.query('DELETE FROM messaging_senders WHERE id = ANY($1)', [senderIds]);
    senderIds.length = 0;
  });

  afterAll(async () => {
    try {
      if (recipient) await cleanupTestTeacher(db, recipient);
      if (instituteA) await cleanupTestInstitute(db, instituteA);
      if (instituteB) await cleanupTestInstitute(db, instituteB);
      await pool?.end();
      await superPool?.end();
    } finally {
      await releaseLock?.();
    }
  });

  describe("a sender's own limit", () => {
    it('reports 50% at the 5th of 10 messages, then each level once, up to 100% at the 10th', async () => {
      const id = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 10,
      });
      const { alerts, events } = newAlerts();
      const perMessage: number[][] = [];

      for (let message = 1; message <= 11; message += 1) {
        await addSent(id, instituteA.tenantId);
        const before = events.length;
        alerts.afterSent(id, instituteA.tenantId);
        await alerts.settled();
        perMessage.push(events.slice(before).map((event) => event.threshold));
      }

      expect(perMessage).toEqual([[], [], [], [], [50], [60], [70], [80], [90], [100], []]);
      expect(events[0]).toMatchObject({ senderId: id, instituteId: null, sent: 5, cap: 10 });
    });

    it('reports a jump from 40% to 85% once, at 80%, and counts the levels below as covered', async () => {
      const id = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 100,
      });
      const { alerts, events } = newAlerts();
      await addSent(id, instituteA.tenantId, 40);
      alerts.afterSent(id, instituteA.tenantId);
      await alerts.settled();
      await addSent(id, instituteA.tenantId, 45);

      alerts.afterSent(id, instituteA.tenantId);
      await alerts.settled();

      expect(events.map((event) => event.threshold)).toEqual([80]);
      expect((await recorded(id)).map((row) => row.threshold)).toEqual([50, 60, 70, 80]);
    });

    it('reports a level once when several instances reach it at the same moment', async () => {
      const id = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 10,
      });
      await addSent(id, instituteA.tenantId, 6);
      const instances = Array.from({ length: 6 }, () => newAlerts());

      for (const { alerts } of instances) alerts.afterSent(id, instituteA.tenantId);
      await Promise.all(instances.map(({ alerts }) => alerts.settled()));

      expect(instances.flatMap(({ events }) => events.map((e) => e.threshold))).toEqual([60]);
    });

    it('misses no level and repeats none when messages are sent while a check runs', async () => {
      const id = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 10,
      });
      const { alerts, events } = newAlerts();

      await Promise.all(
        Array.from({ length: 10 }, async () => {
          await addSent(id, instituteA.tenantId);
          alerts.afterSent(id, instituteA.tenantId);
        }),
      );
      await alerts.settled();

      const levels = events.map((event) => event.threshold);
      expect(new Set(levels).size).toBe(levels.length);
      expect(levels.at(-1)).toBe(100);
      expect((await recorded(id)).map((row) => row.threshold)).toEqual([50, 60, 70, 80, 90, 100]);
    });

    it('reports the levels again on the next day in India', async () => {
      const id = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 10,
      });
      const { alerts, events } = newAlerts();
      await addSent(id, instituteA.tenantId, 5);
      alerts.afterSent(id, instituteA.tenantId);
      await alerts.settled();

      clock.shiftMs = 24 * 60 * 60 * 1000;
      await addSent(id, instituteA.tenantId, 5);
      alerts.afterSent(id, instituteA.tenantId);
      await alerts.settled();

      expect(events.map((event) => event.threshold)).toEqual([50, 50]);
      expect(events[0]?.day).not.toBe(events[1]?.day);
    });

    it('counts the last 24 hours only, and only accepted messages', async () => {
      const id = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 10,
      });
      const { alerts, events } = newAlerts();
      await addSent(id, instituteA.tenantId, 9, new Date(Date.now() - 25 * 60 * 60 * 1000));
      await withAdmin(db, mkAdminCtx(CTX), (tx) =>
        tx.insert(notificationDeliveries).values(
          Array.from({ length: 9 }, () => ({
            scope: 'institute',
            tenantId: instituteA.tenantId,
            recipientUserId: recipient.userId,
            type: 'ATTENDANCE_ABSENT',
            channel: 'WHATSAPP' as const,
            provider: 'test',
            status: 'FAILED' as const,
            errorCode: 'TEST',
            senderId: id,
          })),
        ),
      );
      await addSent(id, instituteA.tenantId);

      alerts.afterSent(id, instituteA.tenantId);
      await alerts.settled();

      expect(events).toEqual([]);
    });

    it('does nothing for a sender that was removed', async () => {
      const id = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 1,
      });
      await addSent(id, instituteA.tenantId);
      await withAdmin(db, mkAdminCtx(CTX), (tx) =>
        tx
          .update(messagingSenders)
          .set({ deletedAt: new Date(), deletedBy: SYSTEM_USER_ID })
          .where(eq(messagingSenders.id, id)),
      );
      const { alerts, events } = newAlerts();

      alerts.afterSent(id, instituteA.tenantId);
      await alerts.settled();

      expect(events).toEqual([]);
    });
  });

  describe("an institute's share of the platform's sender", () => {
    it('is reported beside the sender itself, and only for the institute that reached it', async () => {
      const id = await addSender({ scope: 'platform', dailyCap: 100, instituteDailyCap: 10 });
      const { alerts, events } = newAlerts();
      await addSent(id, instituteA.tenantId, 4);
      await addSent(id, instituteB.tenantId, 7);

      for (const tenantId of [instituteA.tenantId, instituteB.tenantId]) {
        alerts.afterSent(id, tenantId);
      }
      await alerts.settled();

      expect(events).toEqual([
        expect.objectContaining({
          instituteId: instituteB.tenantId,
          threshold: 70,
          sent: 7,
          cap: 10,
        }),
      ]);
    });

    it('does not exist without a share limit, for a platform message, or on an own sender', async () => {
      const unlimited = await addSender({ scope: 'platform', dailyCap: 100 });
      const own = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 100,
        instituteDailyCap: 1,
      });
      const { alerts, events } = newAlerts();
      await addSent(unlimited, instituteA.tenantId, 5);
      await addSent(own, instituteA.tenantId, 5);

      alerts.afterSent(unlimited, instituteA.tenantId);
      alerts.afterSent(unlimited, null);
      alerts.afterSent(own, instituteA.tenantId);
      await alerts.settled();

      expect(events).toEqual([]);
    });
  });

  it('a failing check is logged and stays out of the way of the send', async () => {
    const { alerts } = newAlerts();

    // Not a uuid: the database refuses the query.
    expect(() => alerts.afterSent('not-a-uuid', null)).not.toThrow();
    await expect(alerts.settled()).resolves.toBeUndefined();
  });

  describe('who hears of it', () => {
    const roleIds: string[] = [];
    const userIds: string[] = [];
    let manager: string;
    let sequence = 70_000;

    async function addRole(scope: 'platform' | 'institute', abilities: AbilityRule[]) {
      const [role] = await withAdmin(db, mkAdminCtx(CTX), (tx) =>
        tx
          .insert(roles)
          .values({
            ...by,
            name: { en: `Usage ${randomUUID().slice(0, 8)}` },
            scope,
            tenantId: scope === 'institute' ? instituteA.tenantId : null,
            abilities,
            isDefault: false,
            isSystem: false,
          })
          .returning({ id: roles.id }),
      );
      assert(role);
      roleIds.push(role.id);
      return role.id;
    }

    async function addPlatformUser(
      abilities: AbilityRule[],
      change: { isActive?: boolean; status?: 'ACTIVE' | 'SUSPENDED' } = {},
    ) {
      const roleId = await addRole('platform', abilities);
      const suffix = randomUUID().slice(0, 8);
      return withAdmin(db, mkAdminCtx(CTX), async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({
            ...by,
            email: `usage_${suffix}@test.local`,
            username: `usage_${suffix}`,
            passwordHash: 'not-a-real-hash',
            status: change.status ?? 'ACTIVE',
          })
          .returning({ id: users.id });
        assert(user);
        await tx
          .insert(platformMemberships)
          .values({ ...by, userId: user.id, roleId, isActive: change.isActive ?? true });
        userIds.push(user.id);
        return user.id;
      });
    }

    const MANAGES: AbilityRule[] = [{ action: 'manage', subject: 'MessagingSender' }];

    async function handle(event: UsageEvent) {
      const started: FlowWorkflowInput[] = [];
      const temporal = createMock<TemporalClientService>({
        startWorkflowOnce: vi.fn(async (_type: string, options: { args: FlowWorkflowInput[] }) => {
          started.push(...options.args);
          return true;
        }),
      });
      const writes = new NotificationWriteDrizzleRepository(db);
      const listener = new MessagingSenderListener(
        new NotificationDispatcher(
          new NotificationConfigReadDrizzleRepository(db),
          new RecipientReadDrizzleRepository(db),
          writes,
          createMock<ChannelSender>(),
          temporal,
          createMock<EventBusService>({ emit: vi.fn() }),
          new RetryWait(),
        ),
        usage,
      );
      sequence += 1;
      await listener.handleUsageReached(
        event,
        createMock<JetStreamContext>({
          getStream: vi.fn().mockReturnValue('NOTIFICATION'),
          getSequence: vi.fn().mockReturnValue({ stream: sequence, consumer: 1 }),
        }),
      );
      return started;
    }

    async function inApp(senderId: string) {
      const rows = await withAdmin(db, mkAdminCtx(CTX), (tx) =>
        tx
          .select({
            userId: notifications.recipientUserId,
            scope: notifications.scope,
            tenantId: notifications.tenantId,
            title: notifications.title,
            data: notifications.data,
          })
          .from(notifications)
          .where(eq(notifications.type, 'MESSAGING_SENDER_USAGE')),
      );
      return rows.filter((row) => row.data?.senderId === senderId);
    }

    beforeAll(async () => {
      manager = await addPlatformUser(MANAGES);
    });

    afterAll(async () => {
      await superPool.query('DELETE FROM platform_memberships WHERE user_id = ANY($1)', [userIds]);
      await superPool.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
      await superPool.query('DELETE FROM roles WHERE id = ANY($1)', [roleIds]);
    });

    const eventFor = (senderId: string, change: Partial<UsageEvent> = {}): UsageEvent => ({
      senderId,
      instituteId: null,
      day: '2026-12-01',
      threshold: 80,
      sent: 80,
      cap: 100,
      tenantId: null,
      ...change,
    });

    it('every active platform user whose role manages senders, and nobody else', async () => {
      const full = await addPlatformUser([{ action: 'manage', subject: 'all' }]);
      const others = [
        await addPlatformUser([{ action: 'read', subject: 'MessagingSender' }]),
        await addPlatformUser([{ action: 'update', subject: 'MessagingSender' }]),
        await addPlatformUser(MANAGES, { isActive: false }),
        await addPlatformUser(MANAGES, { status: 'SUSPENDED' }),
      ];
      // An institute member whose role carries the same rule is not a platform user.
      const setRole = (roleId: string) =>
        withAdmin(db, mkAdminCtx(CTX), (tx) =>
          tx.update(memberships).set({ roleId }).where(eq(memberships.id, recipient.membershipId)),
        );
      await setRole(await addRole('institute', MANAGES));
      onTestFinished(() => setRole(recipient.roleId).then(() => undefined));
      const id = await addSender({ scope: 'platform', dailyCap: 100 });

      const [input] = await handle(eventFor(id));

      assert(input);
      const told = input.recipients.map(({ userId }) => userId);
      expect(told).toEqual(expect.arrayContaining([manager, full]));
      for (const userId of [...others, recipient.userId]) expect(told).not.toContain(userId);
      expect(input.audience).toEqual({ scope: 'platform', tenantId: null, resellerId: null });
      expect(input.flow.steps).toMatchObject([{ channels: ['EMAIL'], waitMs: null }]);
      const rows = await inApp(id);
      expect(rows.map((row) => row.userId).sort()).toEqual([...told].sort());
      for (const row of rows) expect(row).toMatchObject({ scope: 'platform', tenantId: null });
    });

    it('a redelivered event tells nobody twice', async () => {
      const id = await addSender({ scope: 'platform', dailyCap: 100 });

      const [first] = await handle(eventFor(id));
      const before = await inApp(id);
      const [again] = await handle(eventFor(id));

      expect(again?.flowId).toBe(first?.flowId);
      expect(await inApp(id)).toEqual(before);
    });

    it('names the institute that owns the sender, and the one whose share was reached', async () => {
      const names = async (tenantId: string, en: string) => {
        await withAdmin(db, mkAdminCtx(CTX), (tx) =>
          tx.update(institutes).set({ name: { en } }).where(eq(institutes.id, tenantId)),
        );
      };
      await names(instituteA.tenantId, 'Usage Institute A');
      await names(instituteB.tenantId, 'Usage Institute B');
      const own = await addSender({
        scope: 'institute',
        tenantId: instituteA.tenantId,
        dailyCap: 100,
      });
      const platform = await addSender({ scope: 'platform', dailyCap: 100, instituteDailyCap: 10 });

      await handle(eventFor(own));
      await handle(eventFor(platform, { instituteId: instituteB.tenantId, sent: 8, cap: 10 }));

      expect((await inApp(own))[0]?.title.en).toBe(
        'The WhatsApp number +910000000000 of Usage Institute A has used 80% of its daily limit',
      );
      expect((await inApp(platform))[0]?.title.en).toBe(
        'Usage Institute B has used 80% of its daily WhatsApp share',
      );
    });

    it('an unknown sender tells nobody', async () => {
      const unknown = randomUUID();

      expect(await handle(eventFor(unknown))).toEqual([]);
      expect(await inApp(unknown)).toEqual([]);
    });
  });
});
