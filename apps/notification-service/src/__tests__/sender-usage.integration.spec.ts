/**
 * ROV-331 against the real test database: each level of a sender's daily limit, and of one
 * institute's share of the platform's sender, is reported once a day to the platform users who
 * manage senders, also when an event is lost, repeated or its dispatch fails.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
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
import {
  SenderUsageAlerts,
  USAGE_SHUTDOWN_WAIT_MS,
} from '../delivery/whatsapp/sender-usage-alerts';
import { Clock } from '../delivery/whatsapp/whatsapp-route';
import { MessagingSenderListener } from '../listeners/messaging-sender.listener';
import { NotificationConfigReadDrizzleRepository } from '../repositories/notification-config-read.drizzle-repository';
import { NotificationWriteDrizzleRepository } from '../repositories/notification-write.drizzle-repository';
import { RecipientReadDrizzleRepository } from '../repositories/recipient-read.drizzle-repository';
import {
  SenderUsageDrizzleRepository,
  USAGE_STATEMENT_TIMEOUT_MS,
} from '../repositories/sender-usage.drizzle-repository';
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
  let sequence = 70_000;

  /** The clock both the count window and the alert day are read from. */
  const clock = new (class extends Clock {
    shiftMs = 0;
    override now() {
      return new Date(Date.now() + this.shiftMs);
    }
  })();

  /** One instance's check; `lose` drops the next events, as an unreachable NATS does. */
  function newAlerts() {
    const events: UsageEvent[] = [];
    const bus = { lose: 0 };
    const eventBus = createMock<EventBusService>({
      emit: vi.fn((pattern: string, payload: UsageEvent) => {
        expect(pattern).toBe(PATTERN);
        const event = eventPayloadSchemas[PATTERN].parse(payload);
        if (bus.lose > 0) bus.lose -= 1;
        else events.push(event);
      }),
    });
    return { events, bus, alerts: new SenderUsageAlerts(usage, clock, eventBus) };
  }

  /** The consumer with a Temporal that, like the real one, starts a flow id once. */
  function newConsumer() {
    const flows = new Map<string, FlowWorkflowInput>();
    const failing = { starts: 0 };
    const temporal = createMock<TemporalClientService>({
      startWorkflowOnce: vi.fn(async (_type: string, options: { args: FlowWorkflowInput[] }) => {
        if (failing.starts > 0) {
          failing.starts -= 1;
          throw new Error('Temporal is down');
        }
        const [input] = options.args;
        assert(input);
        if (flows.has(input.flowId)) return false;
        flows.set(input.flowId, input);
        return true;
      }),
    });
    const listener = new MessagingSenderListener(
      new NotificationDispatcher(
        new NotificationConfigReadDrizzleRepository(db),
        new RecipientReadDrizzleRepository(db),
        new NotificationWriteDrizzleRepository(db),
        createMock<ChannelSender>(),
        temporal,
        createMock<EventBusService>({ emit: vi.fn() }),
        new RetryWait(),
      ),
      usage,
    );
    const handle = (event: UsageEvent) => {
      sequence += 1;
      return listener.handleUsageReached(
        event,
        createMock<JetStreamContext>({
          getStream: vi.fn().mockReturnValue('NOTIFICATION'),
          getSequence: vi.fn().mockReturnValue({ stream: sequence, consumer: 1 }),
        }),
      );
    };
    const alerted = () =>
      [...flows.values()].map(({ message }) =>
        message.type === 'MESSAGING_SENDER_USAGE' ? message.params.threshold : null,
      );
    return { handle, flows, failing, alerted };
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
    manager = await addPlatformUser(MANAGES);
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
      await superPool?.query('DELETE FROM platform_memberships WHERE user_id = ANY($1)', [userIds]);
      await superPool?.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
      await superPool?.query('DELETE FROM roles WHERE id = ANY($1)', [roleIds]);
      if (recipient) await cleanupTestTeacher(db, recipient);
      if (instituteA) await cleanupTestInstitute(db, instituteA);
      if (instituteB) await cleanupTestInstitute(db, instituteB);
      await pool?.end();
      await superPool?.end();
    } finally {
      await releaseLock?.();
    }
  });

  /** Platform users who hear of it; the tests that only count alerts need at least one. */
  const roleIds: string[] = [];
  const userIds: string[] = [];
  let manager: string;
  const MANAGES: AbilityRule[] = [{ action: 'manage', subject: 'MessagingSender' }];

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

  async function inApp(senderId: string) {
    const rows = await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .select({
          userId: notifications.recipientUserId,
          scope: notifications.scope,
          tenantId: notifications.tenantId,
          title: notifications.title,
          data: notifications.data,
          flowId: notifications.flowId,
        })
        .from(notifications)
        .where(eq(notifications.type, 'MESSAGING_SENDER_USAGE')),
    );
    return rows.filter((row) => row.data?.senderId === senderId);
  }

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

  function recordingBus() {
    const events: UsageEvent[] = [];
    const eventBus = createMock<EventBusService>({
      emit: vi.fn((_pattern: string, payload: UsageEvent) => {
        events.push(payload);
      }),
    });
    return { events, eventBus };
  }

  const instituteSender = (dailyCap: number) =>
    addSender({ scope: 'institute', tenantId: instituteA.tenantId, dailyCap });

  describe("a sender's own limit", () => {
    it('alerts 50% at the 5th of 10 messages, then each level once, up to 100% at the 10th', async () => {
      const id = await instituteSender(10);
      const { alerts, events } = newAlerts();
      const consumer = newConsumer();
      const perMessage: (number | null)[][] = [];

      for (let message = 1; message <= 11; message += 1) {
        await addSent(id, instituteA.tenantId);
        const before = consumer.alerted().length;
        alerts.check(id, instituteA.tenantId);
        await alerts.settled();
        for (const event of events.splice(0)) await consumer.handle(event);
        perMessage.push(consumer.alerted().slice(before));
      }

      expect(perMessage).toEqual([[], [], [], [], [50], [60], [70], [80], [90], [100], []]);
    });

    it('alerts a jump from 40% to 85% once, at 80%, and records the levels below as covered', async () => {
      const id = await instituteSender(100);
      const { alerts, events } = newAlerts();
      const consumer = newConsumer();
      await addSent(id, instituteA.tenantId, 40);
      alerts.check(id, instituteA.tenantId);
      await alerts.settled();
      await addSent(id, instituteA.tenantId, 45);

      alerts.check(id, instituteA.tenantId);
      await alerts.settled();
      for (const event of events) await consumer.handle(event);

      expect(events).toEqual([
        expect.objectContaining({ senderId: id, instituteId: null, sent: 85, cap: 100 }),
      ]);
      expect(consumer.alerted()).toEqual([80]);
      expect((await recorded(id)).map((row) => row.threshold)).toEqual([50, 60, 70, 80]);
    });

    it('alerts once when several instances reach a level at the same moment', async () => {
      const id = await instituteSender(10);
      await addSent(id, instituteA.tenantId, 6);
      const instances = Array.from({ length: 6 }, () => newAlerts());
      const consumer = newConsumer();

      for (const { alerts } of instances) alerts.check(id, instituteA.tenantId);
      await Promise.all(instances.map(({ alerts }) => alerts.settled()));
      await Promise.all(
        instances.flatMap(({ events }) => events).map((event) => consumer.handle(event)),
      );

      expect(consumer.alerted()).toEqual([60]);
      expect((await inApp(id)).filter((row) => row.userId === manager)).toHaveLength(1);
    });

    it('a check only reads: a lost event is emitted again by the next check', async () => {
      const id = await instituteSender(10);
      const { alerts, events, bus } = newAlerts();
      const consumer = newConsumer();
      await addSent(id, instituteA.tenantId, 5);
      bus.lose = 1;
      alerts.check(id, instituteA.tenantId);
      await alerts.settled();
      expect(events).toEqual([]);
      expect(await recorded(id)).toEqual([]);

      alerts.check(id, instituteA.tenantId);
      await alerts.settled();
      for (const event of events) await consumer.handle(event);

      expect(consumer.alerted()).toEqual([50]);
    });

    it('an emit that throws leaves the level for the next check', async () => {
      const id = await instituteSender(10);
      await addSent(id, instituteA.tenantId, 5);
      const emit = vi.fn().mockImplementationOnce(() => {
        throw new Error('refused payload');
      });
      const alerts = new SenderUsageAlerts(usage, clock, createMock<EventBusService>({ emit }));

      for (let attempt = 0; attempt < 2; attempt += 1) {
        alerts.check(id, instituteA.tenantId);
        await alerts.settled();
      }

      expect(emit).toHaveBeenCalledTimes(2);
    });

    it('a level below a recorded one, delivered late, is dropped', async () => {
      const id = await instituteSender(100);
      const consumer = newConsumer();

      await consumer.handle(eventFor(id, { threshold: 80 }));
      await consumer.handle(eventFor(id, { threshold: 50, sent: 50 }));

      expect(consumer.alerted()).toEqual([80]);
    });

    it('a redelivery after a failed dispatch still alerts, although the level is recorded', async () => {
      const id = await instituteSender(100);
      const consumer = newConsumer();
      consumer.failing.starts = 1;

      await expect(consumer.handle(eventFor(id))).rejects.toThrow('Temporal is down');
      expect((await recorded(id)).map((row) => row.threshold)).toEqual([50, 60, 70, 80]);
      expect(consumer.alerted()).toEqual([]);

      await consumer.handle(eventFor(id));
      await consumer.handle(eventFor(id));

      expect(consumer.alerted()).toEqual([80]);
      expect((await inApp(id)).filter((row) => row.userId === manager)).toHaveLength(1);
    });

    it('runs one check of a sender at a time and covers what came meanwhile', async () => {
      const id = await instituteSender(10);
      await addSent(id, instituteA.tenantId, 10);
      let open = 0;
      let most = 0;
      let runs = 0;
      const watched = createMock<SenderUsageDrizzleRepository>({
        findNewlyReached: vi.fn(async (query) => {
          open += 1;
          runs += 1;
          most = Math.max(most, open);
          const reached = await usage.findNewlyReached(query);
          open -= 1;
          return reached;
        }),
      });
      const { eventBus, events } = recordingBus();
      const alerts = new SenderUsageAlerts(watched, clock, eventBus);

      for (let message = 0; message < 50; message += 1) {
        alerts.check(id, message % 2 === 0 ? instituteA.tenantId : instituteB.tenantId);
      }
      await alerts.settled();

      expect(most).toBe(1);
      expect(runs).toBe(2);
      expect(watched.findNewlyReached).toHaveBeenLastCalledWith(
        expect.objectContaining({
          instituteIds: expect.arrayContaining([instituteA.tenantId, instituteB.tenantId]),
        }),
      );
      expect(events.at(-1)?.threshold).toBe(100);
    });

    it('a check that comes in as the last one ends is not lost', async () => {
      const calls: (() => void)[] = [];
      const repository = createMock<SenderUsageDrizzleRepository>({
        findNewlyReached: vi.fn(async () => {
          // Runs in the microtasks around the end of the check.
          queueMicrotask(() => calls.shift()?.());
          return [];
        }),
      });
      const alerts = new SenderUsageAlerts(repository, clock, createMock<EventBusService>());
      let asked = 1;
      const askAgainAfter = (turns: number): void => {
        if (turns > 0) {
          queueMicrotask(() => askAgainAfter(turns - 1));
          return;
        }
        asked += 1;
        alerts.check('sender', null);
      };
      for (let turns = 0; turns < 8; turns += 1) calls.push(() => askAgainAfter(turns));

      alerts.check('sender', null);
      await alerts.settled();
      await new Promise((resolve) => setImmediate(resolve));
      await alerts.settled();

      expect(asked).toBe(9);
      expect(repository.findNewlyReached).toHaveBeenCalledTimes(9);
    });

    it('counts nothing more once 100% is recorded for the day', async () => {
      const id = await instituteSender(10);
      await newConsumer().handle(eventFor(id, { threshold: 100, sent: 10, cap: 10 }));
      await addSent(id, instituteA.tenantId, 20);
      const { alerts, events } = newAlerts();

      alerts.check(id, instituteA.tenantId);
      await alerts.settled();

      expect(events).toEqual([]);
    });

    it('gives up after its statement timeout instead of waiting for the database', async () => {
      const id = await instituteSender(10);
      await addSent(id, instituteA.tenantId, 5);
      const { alerts, events } = newAlerts();
      const blocker = await superPool.connect();
      try {
        await blocker.query('BEGIN');
        await blocker.query('LOCK TABLE messaging_sender_usage_alerts IN ACCESS EXCLUSIVE MODE');
        alerts.check(id, instituteA.tenantId);
        const ended = alerts.settled().then(() => 'gave up');
        const limit = setTimeout(USAGE_STATEMENT_TIMEOUT_MS + 2_000, 'still waiting');
        expect(await Promise.race([ended, limit])).toBe('gave up');
        expect(events).toEqual([]);
      } finally {
        await blocker.query('ROLLBACK');
        blocker.release();
      }
      alerts.check(id, instituteA.tenantId);
      await alerts.settled();
      expect(events.map((event) => event.threshold)).toEqual([50]);
    });

    it('alerts the levels again on the next day in India', async () => {
      const id = await instituteSender(10);
      const { alerts, events } = newAlerts();
      const consumer = newConsumer();
      for (const shiftMs of [0, 24 * 60 * 60 * 1000]) {
        clock.shiftMs = shiftMs;
        await addSent(id, instituteA.tenantId, 5);
        alerts.check(id, instituteA.tenantId);
        await alerts.settled();
        for (const event of events.splice(0)) await consumer.handle(event);
      }

      expect(consumer.alerted()).toEqual([50, 50]);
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

      alerts.check(id, instituteA.tenantId);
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

      alerts.check(id, instituteA.tenantId);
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
        alerts.check(id, tenantId);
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

      alerts.check(unlimited, instituteA.tenantId);
      alerts.check(unlimited, null);
      alerts.check(own, instituteA.tenantId);
      await alerts.settled();

      expect(events).toEqual([]);
    });
  });

  describe('shutdown', () => {
    it('waits for the check in flight, so its event still goes out', async () => {
      const id = await instituteSender(10);
      await addSent(id, instituteA.tenantId, 5);
      const { alerts, events } = newAlerts();
      alerts.check(id, instituteA.tenantId);
      expect(events).toEqual([]);

      await alerts.beforeApplicationShutdown();

      expect(events.map((event) => event.threshold)).toEqual([50]);
    });

    it('does not wait longer than its cap', async () => {
      const stuck = createMock<SenderUsageDrizzleRepository>({
        findNewlyReached: vi.fn(() => new Promise<never>(() => {})),
      });
      const alerts = new SenderUsageAlerts(stuck, clock, createMock<EventBusService>());
      alerts.check('sender', null);
      const started = Date.now();

      await alerts.beforeApplicationShutdown();

      expect(Date.now() - started).toBeLessThan(USAGE_SHUTDOWN_WAIT_MS + 1_000);
    });
  });

  it('a failing check is logged and stays out of the way of the send', async () => {
    const { alerts } = newAlerts();

    // Not a uuid: the database refuses the query.
    expect(() => alerts.check('not-a-uuid', null)).not.toThrow();
    await expect(alerts.settled()).resolves.toBeUndefined();
  });

  describe('who hears of it', () => {
    async function handle(event: UsageEvent) {
      const consumer = newConsumer();
      await consumer.handle(event);
      return [...consumer.flows.values()];
    }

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

    it("one admin's reading does not end the flow for the others: the rows carry no flow id", async () => {
      const id = await addSender({ scope: 'platform', dailyCap: 100 });

      const [input] = await handle(eventFor(id));

      expect(input?.flowId).toBeTruthy();
      const rows = await inApp(id);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.flowId).toBeNull();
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
