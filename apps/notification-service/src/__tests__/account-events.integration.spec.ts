/**
 * ROV-334 against the real test database and Redis: signed provider events about accounts and
 * numbers, through the controller, and what they change about the next send. The provider is a
 * local HTTP server that accepts every message.
 */
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type RawBodyRequest, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MessageTemplateCategory, MessagingSenderStatus } from '@roviq/common-types';
import {
  createDrizzleDb,
  type DrizzleDB,
  messagingAccountEvents,
  messagingSenderSecrets,
  messagingSenders,
  mkAdminCtx,
  mkInstituteCtx,
  phoneNumbers,
  SYSTEM_USER_ID,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { senderResetKeys } from '@roviq/redis';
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
import { eq, inArray } from 'drizzle-orm';
import type { Request } from 'express';
import type { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppWebhookController } from '../controllers/whatsapp-webhook.controller.ts';
import { ChannelAdapters } from '../delivery/adapters/channel-adapters.ts';
import { WhatsAppCloudAdapter } from '../delivery/adapters/whatsapp-cloud.adapter.ts';
import { ChannelSender } from '../delivery/channel-sender.ts';
import { GuardianConsentGate } from '../delivery/consent-gate.ts';
import { ProviderBreaker } from '../delivery/rate/provider-breaker.ts';
import type { SenderUsageAlerts } from '../delivery/whatsapp/sender-usage-alerts.ts';
import { TemplateSendability } from '../delivery/whatsapp/template-sendability.ts';
import { WHATSAPP_CLOUD_PROVIDER } from '../delivery/whatsapp/whatsapp-cloud.client.ts';
import { WhatsAppCloud } from '../delivery/whatsapp/whatsapp-cloud.ts';
import { Clock, WhatsAppRoute } from '../delivery/whatsapp/whatsapp-route.ts';
import { ConsentReadDrizzleRepository } from '../repositories/consent-read.drizzle-repository.ts';
import { ContactReadDrizzleRepository } from '../repositories/contact-read.drizzle-repository.ts';
import { MessagingAccountDrizzleRepository } from '../repositories/messaging-account.drizzle-repository.ts';
import { MessagingInboundDrizzleRepository } from '../repositories/messaging-inbound.drizzle-repository.ts';
import { MessagingSenderDrizzleRepository } from '../repositories/messaging-sender.drizzle-repository.ts';
import { MessagingTemplateDrizzleRepository } from '../repositories/messaging-template.drizzle-repository.ts';
import { NotificationWriteDrizzleRepository } from '../repositories/notification-write.drizzle-repository.ts';
import { RecipientReadDrizzleRepository } from '../repositories/recipient-read.drizzle-repository.ts';
import type { CanarySelfTest } from '../services/canary-self-test.service.ts';
import { FlowArrivals } from '../services/flow-arrivals.service.ts';
import { MessagingAccountEvents } from '../services/messaging-account-events.service.ts';
import type { TemplateSyncStarter } from '../services/template-sync-starter.service.ts';
import { WhatsAppWebhookService } from '../services/whatsapp-webhook.service.ts';
import { NotificationMetrics } from '../telemetry/notification-metrics.ts';
import { captureLog } from './captured-log.ts';
import { emptyAllowList, noDeliveryLimits, testRedis } from './delivery-limits.ts';

const CTX = 'test:account-events';
const by = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const APP_SECRET = 'spec-app-secret';
/** 12:00 in India: outside quiet hours. */
const NOON = new Date('2026-11-23T06:30:00.000Z');
const T0 = 1_763_000_000;

class SetClock extends Clock {
  at = NOON;
  override now(): Date {
    return this.at;
  }
}
const minutesLater = (minutes: number) => new Date(NOON.getTime() + minutes * 60_000);

const randomDigits = () =>
  `9${Math.floor(Math.random() * 1e9)
    .toString()
    .padStart(9, '0')}`;

describe('provider account and number events (integration)', () => {
  const run = randomUUID().slice(0, 8);
  const ACCOUNT_A = `acct-a-${run}`;
  const ACCOUNT_P = `acct-p-${run}`;
  let pool: pg.Pool;
  let superPool: pg.Pool;
  let db: DrizzleDB;
  let redis: Redis;
  let server: Server;
  let releaseLock: (() => Promise<void>) | null = null;
  let instituteA: TestInstitute;
  let instituteB: TestInstitute;
  let person: TestTeacher;
  let personB: TestTeacher;
  let sender: ChannelSender;
  let controller: WhatsAppWebhookController;
  let breaker: ProviderBreaker;
  let cloud: WhatsAppCloud;
  const clock = new SetClock();
  const metrics = new NotificationMetrics();
  const usage = createMock<SenderUsageAlerts>({ check: vi.fn() });
  const phone = randomDigits();
  const senderIds: string[] = [];
  const sentFrom: string[] = [];
  let seq = 0;

  interface Options {
    account: string;
    tenantId?: string;
    status?: MessagingSenderStatus;
    dailyCap?: number;
  }

  async function addSender(options: Options) {
    seq += 1;
    const numberId = `number-${run}-${seq}`;
    const display = `+91${randomDigits()}`;
    const id = await withAdmin(db, mkAdminCtx(CTX), async (tx) => {
      const [row] = await tx
        .insert(messagingSenders)
        .values({
          ...by,
          scope: options.tenantId ? 'institute' : 'platform',
          tenantId: options.tenantId ?? null,
          channel: 'WHATSAPP',
          provider: WHATSAPP_CLOUD_PROVIDER,
          providerNumberId: numberId,
          providerAccountId: options.account,
          displayNumber: display,
          status: options.status ?? 'ACTIVE',
          dailyCap: options.dailyCap ?? 1000,
        })
        .returning({ id: messagingSenders.id });
      assert(row);
      await tx
        .insert(messagingSenderSecrets)
        .values({ ...by, senderId: row.id, accessTokenEncrypted: cloud.cipher.encrypt('token') });
      return row.id;
    });
    senderIds.push(id);
    return { id, numberId, display };
  }

  async function state(id: string) {
    const [row] = await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .select({
          status: messagingSenders.status,
          quality: messagingSenders.qualityRating,
          limit: messagingSenders.providerDailyLimit,
          dailyCap: messagingSenders.dailyCap,
          version: messagingSenders.version,
          updatedBy: messagingSenders.updatedBy,
        })
        .from(messagingSenders)
        .where(eq(messagingSenders.id, id)),
    );
    assert(row);
    return row;
  }

  const events = (accounts = [ACCOUNT_A, ACCOUNT_P]) =>
    withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .select({
          account: messagingAccountEvents.providerAccountId,
          field: messagingAccountEvents.field,
          kind: messagingAccountEvents.kind,
          alert: messagingAccountEvents.alert,
          aboutNumber: messagingAccountEvents.aboutNumber,
          senderId: messagingAccountEvents.senderId,
          detail: messagingAccountEvents.detail,
        })
        .from(messagingAccountEvents)
        .where(inArray(messagingAccountEvents.providerAccountId, accounts))
        .orderBy(messagingAccountEvents.id),
    );

  function post(payload: unknown, secret = APP_SECRET) {
    const rawBody = Buffer.from(JSON.stringify(payload), 'utf8');
    const signature = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    return controller.receive(createMock<RawBodyRequest<Request>>({ rawBody }), signature);
  }
  const entry = (account: string, field: string, value: unknown, time: number | null = T0) => ({
    entry: [{ id: account, time, changes: [{ field, value }] }],
  });
  const quality = (
    account: string,
    display: string,
    value: Record<string, unknown>,
    time?: number | null,
  ) =>
    entry(
      account,
      'phone_number_quality_update',
      { display_phone_number: display.replace('+', ''), ...value },
      time,
    );
  const ban = (account: string, banState: string, time?: number | null) =>
    entry(
      account,
      'account_update',
      { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: banState } },
      time,
    );
  const preference = (numberId: string, value: 'stop' | 'resume', timestamp: unknown) => ({
    entry: [
      {
        id: ACCOUNT_A,
        changes: [
          {
            field: 'user_preferences',
            value: {
              metadata: { phone_number_id: numberId },
              user_preferences: [
                { wa_id: `91${phone}`, category: 'marketing_messages', value, timestamp },
              ],
            },
          },
        ],
      },
    ],
  });

  /** One send of an ordinary message to the person, under a template of the category. */
  async function send(
    institute: TestInstitute = instituteA,
    category: MessageTemplateCategory = 'UTILITY',
    recipient: TestTeacher = person,
  ) {
    const outcome = await sender.attempt({
      type: 'APPROVAL_REQUESTED',
      channel: 'WHATSAPP',
      audience: { scope: 'institute', tenantId: institute.tenantId, resellerId: null },
      recipientUserId: recipient.userId,
      notificationId: null,
      flowId: null,
      channelEnabled: true,
      critical: false,
      digest: false,
      deferrable: true,
      attempt: 1,
      address: 'lookup',
      data: {},
      compose: () => ({ subject: 's', body: 'b' }),
      template: (locale) => ({
        name: `spec_${category.toLowerCase()}_${run}`,
        languageCode: locale,
        category,
        bodyVariables: [],
        buttonPath: 'x',
      }),
    });
    return outcome.status === 'SKIPPED' ? outcome.skipReason : outcome.status;
  }

  async function removeSenders() {
    for (const table of [
      'notification_deliveries',
      'messaging_opt_outs',
      'messaging_inbound_events',
      'messaging_sender_usage_alerts',
    ]) {
      await superPool.query(`DELETE FROM ${table} WHERE sender_id = ANY($1)`, [senderIds]);
    }
    await superPool.query(
      'DELETE FROM messaging_account_events WHERE provider_account_id = ANY($1)',
      [[ACCOUNT_A, ACCOUNT_P]],
    );
    await superPool.query('DELETE FROM messaging_senders WHERE id = ANY($1)', [senderIds]);
    for (const id of senderIds) await redis.del(...senderResetKeys(id));
    senderIds.length = 0;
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
    redis = testRedis();
    instituteA = await createTestInstitute(db);
    instituteB = await createTestInstitute(db);
    person = await createTestTeacher(db, instituteA.tenantId);
    personB = await createTestTeacher(db, instituteB.tenantId);
    await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx.insert(phoneNumbers).values([
        { ...by, userId: person.userId, isPrimary: true, countryCode: '+91', number: phone },
        {
          ...by,
          userId: personB.userId,
          isPrimary: true,
          countryCode: '+91',
          number: randomDigits(),
        },
      ]),
    );
    for (const account of [ACCOUNT_A, ACCOUNT_P]) {
      for (const category of ['UTILITY', 'MARKETING']) {
        await superPool.query(
          `INSERT INTO messaging_templates
             (provider_account_id, name, language, declared_category, approved_category,
              content_hash, status, created_by, updated_by)
           VALUES ($1, $2, 'en', $3, $3, 'h', 'APPROVED', $4, $4)`,
          [account, `spec_${category.toLowerCase()}_${run}`, category, SYSTEM_USER_ID],
        );
      }
    }
    server = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        sentFrom.push((req.url ?? '').split('/')[1] ?? '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    cloud = new WhatsAppCloud(
      new ConfigService({
        NOTIFICATION_WHATSAPP_PROVIDER: 'cloud',
        WHATSAPP_API_BASE_URL: `http://127.0.0.1:${port}`,
        WHATSAPP_APP_SECRET: APP_SECRET,
        WHATSAPP_WEBHOOK_VERIFY_TOKEN: 'spec-verify-token',
        MESSAGING_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      }),
    );
    breaker = new ProviderBreaker(redis);
    const senders = new MessagingSenderDrizzleRepository(db);
    const templates = new MessagingTemplateDrizzleRepository(db);
    const sendability = new TemplateSendability(templates);
    const [rate] = noDeliveryLimits();
    sender = new ChannelSender(
      new ChannelAdapters([new WhatsAppCloudAdapter(cloud)]),
      new GuardianConsentGate(new ConsentReadDrizzleRepository(db)),
      new ContactReadDrizzleRepository(db),
      new NotificationWriteDrizzleRepository(db),
      new WhatsAppRoute(senders, new RecipientReadDrizzleRepository(db), clock, sendability),
      metrics,
      rate,
      breaker,
      usage,
      emptyAllowList(db),
    );
    controller = new WhatsAppWebhookController(
      cloud,
      new WhatsAppWebhookService(
        senders,
        new MessagingInboundDrizzleRepository(db),
        cloud,
        clock,
        new FlowArrivals(createMock<TemporalClientService>()),
        metrics,
        templates,
        sendability,
        createMock<TemplateSyncStarter>(),
        createMock<CanarySelfTest>(),
      ),
      new MessagingAccountEvents(
        new MessagingAccountDrizzleRepository(db),
        breaker,
        usage,
        metrics,
      ),
      metrics,
      clock,
    );
  }, PLATFORM_SENDER_LOCK_WAIT_MS);

  beforeEach(async () => {
    await removeSenders();
    sentFrom.length = 0;
    clock.at = NOON;
    vi.mocked(usage.check).mockClear();
  });

  afterAll(async () => {
    try {
      if (db) {
        await removeSenders();
        await superPool.query(
          'DELETE FROM messaging_templates WHERE provider_account_id = ANY($1)',
          [[ACCOUNT_A, ACCOUNT_P]],
        );
        const people = [person, personB].filter(Boolean);
        for (const one of people) {
          await superPool.query(
            'DELETE FROM notification_deliveries WHERE recipient_user_id = $1',
            [one.userId],
          );
          await withAdmin(db, mkAdminCtx(CTX), (tx) =>
            tx.delete(phoneNumbers).where(eq(phoneNumbers.userId, one.userId)),
          );
          await cleanupTestTeacher(db, one);
        }
        if (instituteA) await cleanupTestInstitute(db, instituteA);
        if (instituteB) await cleanupTestInstitute(db, instituteB);
      }
      if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
      redis?.disconnect();
      await pool?.end();
      await superPool?.end();
    } finally {
      await releaseLock?.();
    }
  });

  describe('quality and limit of a number', () => {
    it("stores both, sends up to the provider's lower limit, and refuses the next as sender_cap", async () => {
      const own = await addSender({
        account: ACCOUNT_A,
        tenantId: instituteA.tenantId,
        dailyCap: 5,
      });

      await post(
        quality(ACCOUNT_A, own.display, {
          event: 'DOWNGRADE',
          max_daily_conversations_per_business: 2,
          quality_rating: 'RED',
        }),
      );

      expect(await state(own.id)).toMatchObject({
        quality: 'RED',
        limit: 2,
        dailyCap: 5,
        updatedBy: SYSTEM_USER_ID,
      });
      expect(usage.check).toHaveBeenCalledWith(own.id, null);
      expect([await send(), await send(), await send()]).toEqual(['SENT', 'SENT', 'sender_cap']);
      expect(await events()).toMatchObject([
        { field: 'phone_number_quality_update', kind: 'DOWNGRADE', alert: 'QUALITY_LOW' },
      ]);
    });

    it('does not raise the configured cap when the provider raises its limit', async () => {
      const own = await addSender({
        account: ACCOUNT_A,
        tenantId: instituteA.tenantId,
        dailyCap: 1,
      });

      await post(
        quality(ACCOUNT_A, own.display, {
          event: 'UPGRADE',
          max_daily_conversations_per_business: 'TIER_100K',
        }),
      );

      expect(await state(own.id)).toMatchObject({ dailyCap: 1, limit: 100_000 });
      expect([await send(), await send()]).toEqual(['SENT', 'sender_cap']);
    });

    it('changes only the number the event names', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const other = await addSender({ account: ACCOUNT_A, tenantId: instituteB.tenantId });

      await post(quality(ACCOUNT_A, own.display, { event: 'FLAGGED' }));
      await post(quality(ACCOUNT_A, '+15550000000', { event: 'FLAGGED' }, T0 + 1));

      expect((await state(own.id)).quality).toBe('FLAGGED');
      expect((await state(other.id)).quality).toBeNull();
      expect((await events()).map((e) => e.alert)).toEqual(['FLAGGED', 'FLAGGED']);
    });

    it('keeps a newer reading when an older event arrives late', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });

      await post(
        quality(ACCOUNT_A, own.display, { event: 'UPGRADE', current_limit: 'TIER_10K' }, T0 + 60),
      );
      await post(
        quality(ACCOUNT_A, own.display, { event: 'DOWNGRADE', current_limit: 'TIER_250' }),
      );

      expect((await state(own.id)).limit).toBe(10_000);
      expect(await events()).toHaveLength(2);
    });

    it('gives every sender of the account the limit of an account-wide event', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const other = await addSender({ account: ACCOUNT_A, tenantId: instituteB.tenantId });

      await post(
        entry(ACCOUNT_A, 'business_capability_update', {
          max_daily_conversations_per_business: 250,
        }),
      );

      expect([(await state(own.id)).limit, (await state(other.id)).limit]).toEqual([250, 250]);
      expect((await events())[0]?.alert).toBe('LIMIT_LOWERED');
    });
  });

  describe('readings in another order than they happened', () => {
    const capability = (limit: number, time: number | null) =>
      entry(
        ACCOUNT_A,
        'business_capability_update',
        { max_daily_conversations_per_business: limit },
        time,
      );
    const own = () => addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });

    it('keeps the newer limit whichever field it came under, and raises no alert for the older', async () => {
      const { id, display } = await own();

      await post(
        quality(ACCOUNT_A, display, { event: 'UPGRADE', current_limit: 'TIER_10K' }, T0 + 60),
      );
      await post(capability(250, T0));
      expect((await state(id)).limit).toBe(10_000);

      await post(capability(2000, T0 + 120));
      await post(
        quality(ACCOUNT_A, display, { event: 'DOWNGRADE', current_limit: 'TIER_250' }, T0 + 90),
      );
      expect((await state(id)).limit).toBe(2000);
      expect((await events()).map((e) => e.alert)).toEqual([null, null, 'LIMIT_LOWERED', null]);
    });

    it('applies an older limit when the newer event gave none, and an older flag not', async () => {
      const { id, display } = await own();

      await post(quality(ACCOUNT_A, display, { event: 'UNFLAGGED' }, T0 + 60));
      await post(quality(ACCOUNT_A, display, { event: 'FLAGGED', current_limit: 'TIER_250' }, T0));

      expect(await state(id)).toMatchObject({ limit: 250, quality: null });
      expect((await events()).map((e) => e.alert)).toEqual([null, 'LIMIT_LOWERED']);
    });

    it("does not let one number's newer limit hide another's", async () => {
      const first = await own();
      const second = await addSender({ account: ACCOUNT_A, tenantId: instituteB.tenantId });

      await post(quality(ACCOUNT_A, first.display, { current_limit: 'TIER_2K' }, T0 + 60));
      await post(quality(ACCOUNT_A, second.display, { current_limit: 'TIER_250' }, T0));

      expect([(await state(first.id)).limit, (await state(second.id)).limit]).toEqual([2000, 250]);
    });

    it('places an event without a time at its arrival, and one from the future too', async () => {
      const { id } = await own();

      await post(capability(250, 4_000_000_000));
      clock.at = minutesLater(1);
      await post(capability(2000, null));

      expect((await state(id)).limit).toBe(2000);
    });

    it('still blocks for a restriction older than the report of its end', async () => {
      const { id } = await own();

      await post(ban(ACCOUNT_A, 'REINSTATE', T0 + 60));
      await post(ban(ACCOUNT_A, 'DISABLE', T0));

      expect((await state(id)).status).toBe('BLOCKED');
    });
  });

  describe('a limit the column cannot hold', () => {
    it.each([0.5, 0, 2_147_483_648, 1e300])(
      '%s writes none, and the report after it in the same call is read',
      async (limit) => {
        const { id, numberId } = await addSender({
          account: ACCOUNT_A,
          tenantId: instituteA.tenantId,
        });
        expect(await send()).toBe('SENT');
        const { rows } = await superPool.query<{ message_id: string }>(
          `SELECT provider_message_id AS message_id FROM notification_deliveries WHERE sender_id = $1`,
          [id],
        );
        const ignored = vi.spyOn(metrics, 'webhookIgnored');

        await expect(
          post({
            entry: [
              {
                id: ACCOUNT_A,
                time: T0,
                changes: [
                  {
                    field: 'business_capability_update',
                    value: { max_daily_conversations_per_business: limit },
                  },
                  {
                    field: 'messages',
                    value: {
                      metadata: { phone_number_id: numberId },
                      statuses: [{ id: rows[0]?.message_id, status: 'delivered' }],
                    },
                  },
                ],
              },
            ],
          }),
        ).resolves.toBe('ok');

        expect((await state(id)).limit).toBeNull();
        expect(ignored.mock.calls).toEqual([['unparsed']]);
        ignored.mockRestore();
        const delivered = await superPool.query(
          `SELECT 1 FROM notification_deliveries WHERE sender_id = $1 AND status = 'DELIVERED'`,
          [id],
        );
        expect(delivered.rowCount).toBe(1);
      },
    );
  });

  it('handles the rest of a call when one change fails in the database, and repeats safely', async () => {
    const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
    const other = await addSender({ account: ACCOUNT_P });
    const call = {
      entry: [
        { id: ACCOUNT_A, time: T0, changes: ban(ACCOUNT_A, 'DISABLE').entry[0]?.changes },
        { id: ACCOUNT_P, time: T0, changes: ban(ACCOUNT_P, 'DISABLE').entry[0]?.changes },
        ...preference(own.numberId, 'stop', T0).entry,
      ],
    };
    // The first event's row cannot be written: every other change is in a transaction of its own.
    const failing = vi
      .spyOn(MessagingAccountDrizzleRepository.prototype, 'record')
      .mockRejectedValueOnce(new Error('database down'));

    await expect(post(call)).rejects.toThrow('database down');
    failing.mockRestore();

    expect((await state(own.id)).status).toBe('ACTIVE');
    expect((await state(other.id)).status).toBe('BLOCKED');
    const optOuts = async () =>
      (await superPool.query('SELECT 1 FROM messaging_opt_outs WHERE sender_id = $1', [own.id]))
        .rowCount;
    expect(await optOuts()).toBe(1);
    const otherAfter = await state(other.id);

    await expect(post(call)).resolves.toBe('ok');

    expect((await state(own.id)).status).toBe('BLOCKED');
    expect(await state(other.id)).toEqual(otherAfter);
    expect(await optOuts()).toBe(1);
    expect(await events()).toHaveLength(2);
  });

  describe('a restricted account', () => {
    it("blocks every sender of it, and the institute's next message goes through the platform's", async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const paused = await addSender({
        account: ACCOUNT_A,
        tenantId: instituteB.tenantId,
        status: 'PAUSED',
      });
      const platform = await addSender({ account: ACCOUNT_P });
      expect(await send()).toBe('SENT');

      await post(ban(ACCOUNT_A, 'DISABLE'));

      for (const blocked of [own, paused]) {
        expect(await state(blocked.id)).toMatchObject({
          status: 'BLOCKED',
          updatedBy: SYSTEM_USER_ID,
        });
        expect((await breaker.allow(`sender:${blocked.id}`)).ok).toBe(false);
      }
      expect((await state(platform.id)).status).toBe('ACTIVE');
      expect(await send()).toBe('SENT');
      expect(sentFrom).toEqual([own.numberId, platform.numberId]);
      expect(await events()).toMatchObject([{ account: ACCOUNT_A, alert: 'RESTRICTED' }]);
    });

    it("says so when it is the platform's own: an institute without a sender sends nothing", async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      await addSender({ account: ACCOUNT_P });

      await post(entry(ACCOUNT_P, 'account_update', { event: 'ACCOUNT_DELETED' }));

      expect(await send(instituteB, 'UTILITY', personB)).toBe('no_provider');
      expect(await send()).toBe('SENT');
      expect(sentFrom).toEqual([own.numberId]);
      expect(await events()).toMatchObject([{ account: ACCOUNT_P, alert: 'PLATFORM_RESTRICTED' }]);
    });

    it('never activates a sender when the restriction ends', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });

      await post(ban(ACCOUNT_A, 'DISABLE'));
      await post(ban(ACCOUNT_A, 'REINSTATE', T0 + 60));

      expect((await state(own.id)).status).toBe('BLOCKED');
      expect((await events()).map((e) => e.alert)).toEqual(['RESTRICTED', 'LIFTED']);
    });

    it('changes nothing the second time, however the repeats arrive', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      await Promise.all([post(ban(ACCOUNT_A, 'DISABLE')), post(ban(ACCOUNT_A, 'DISABLE'))]);
      const after = await state(own.id);
      // An admin put it back; a late repeat of the old event must not block it again.
      await superPool.query(`UPDATE messaging_senders SET status = 'ACTIVE' WHERE id = $1`, [
        own.id,
      ]);

      await post(ban(ACCOUNT_A, 'DISABLE'));

      expect(await state(own.id)).toEqual({ ...after, status: 'ACTIVE' });
      expect(await events()).toHaveLength(1);
    });

    it('opens the breaker again when a repeat finds the sender still blocked', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      await post(ban(ACCOUNT_A, 'DISABLE'));
      await redis.del(...senderResetKeys(own.id));
      expect((await breaker.allow(`sender:${own.id}`)).ok).toBe(true);

      await post(ban(ACCOUNT_A, 'DISABLE'));

      expect((await breaker.allow(`sender:${own.id}`)).ok).toBe(false);
      expect(await events()).toHaveLength(1);
    });

    it('is blocked again by a second restriction that carries no time, and not by a repeat', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const activate = () =>
        superPool.query(`UPDATE messaging_senders SET status = 'ACTIVE' WHERE id = $1`, [own.id]);
      await post(ban(ACCOUNT_A, 'DISABLE', null));
      expect((await state(own.id)).status).toBe('BLOCKED');
      await activate();

      clock.at = minutesLater(10);
      await post(ban(ACCOUNT_A, 'DISABLE', null));
      expect((await state(own.id)).status).toBe('ACTIVE');

      await post(ban(ACCOUNT_A, 'REINSTATE', null));
      clock.at = minutesLater(120);
      await post(ban(ACCOUNT_A, 'DISABLE', null));
      expect((await state(own.id)).status).toBe('BLOCKED');
      expect((await events()).map((e) => e.alert)).toEqual(['RESTRICTED', 'LIFTED', 'RESTRICTED']);
    });

    it('is blocked again by a new restriction', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      await post(ban(ACCOUNT_A, 'DISABLE'));
      await superPool.query(`UPDATE messaging_senders SET status = 'ACTIVE' WHERE id = $1`, [
        own.id,
      ]);

      await post(ban(ACCOUNT_A, 'DISABLE', T0 + 3600));

      expect((await state(own.id)).status).toBe('BLOCKED');
    });
  });

  describe('security and name events', () => {
    it('alerts on a changed PIN, keeps a name decision, and stores no person, name or number', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const display = own.display.replace('+', '');

      await post(
        entry(ACCOUNT_A, 'security', {
          display_phone_number: display,
          event: 'PIN_RESET_REQUEST',
          requester: '61555822107539',
        }),
      );
      await post(
        entry(ACCOUNT_A, 'phone_number_name_update', {
          display_phone_number: display,
          decision: 'REJECTED',
          requested_verified_name: 'Saraswati Vidya Mandir',
          rejection_reason: 'NAME_EMPLOYEE_ISSUE',
        }),
      );

      const rows = await events();
      expect(rows).toEqual([
        {
          account: ACCOUNT_A,
          field: 'security',
          kind: 'PIN_RESET_REQUEST',
          alert: 'SECURITY',
          aboutNumber: true,
          senderId: own.id,
          detail: {},
        },
        {
          account: ACCOUNT_A,
          field: 'phone_number_name_update',
          kind: 'REJECTED',
          alert: null,
          aboutNumber: true,
          senderId: own.id,
          detail: { reason: 'NAME_EMPLOYEE_ISSUE' },
        },
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/61555822107539|Saraswati/);
      expect((await state(own.id)).status).toBe('ACTIVE');
    });
  });

  describe('what is not acted on', () => {
    it('a body the app secret did not sign answers 401 and changes nothing', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });

      await expect(post(ban(ACCOUNT_A, 'DISABLE'), 'another-secret')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );

      expect((await state(own.id)).status).toBe('ACTIVE');
      expect(await events()).toEqual([]);
    });

    it('an event of an account without a live sender here stores nothing', async () => {
      const removed = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      await superPool.query(
        'UPDATE messaging_senders SET deleted_at = now(), deleted_by = $2 WHERE id = $1',
        [removed.id, SYSTEM_USER_ID],
      );

      await expect(post(ban(ACCOUNT_A, 'DISABLE'))).resolves.toBe('ok');
      await expect(post(ban(`acct-elsewhere-${run}`, 'DISABLE'))).resolves.toBe('ok');

      expect(await events([ACCOUNT_A, `acct-elsewhere-${run}`])).toEqual([]);
      expect((await state(removed.id)).status).toBe('ACTIVE');
    });

    it('a field nothing handles answers 200, is counted, and nothing of it is stored or logged', async () => {
      await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const ignored = vi.spyOn(metrics, 'webhookIgnored');
      const log = captureLog();

      await expect(
        post({
          entry: [
            {
              id: ACCOUNT_A,
              time: T0,
              changes: [
                { field: 'calls', value: { from: '919111111111', note: 'a private call' } },
                { field: 'added_since', value: { text: 'a private text' } },
              ],
            },
          ],
        }),
      ).resolves.toBe('ok');

      expect(ignored.mock.calls).toEqual([['calls'], ['other']]);
      expect(await events()).toEqual([]);
      const { rows } = await superPool.query(
        'SELECT 1 FROM messaging_inbound_events WHERE sender_id = ANY($1)',
        [senderIds],
      );
      expect(rows).toEqual([]);
      log.stop();
      expect(log.lines.join('\n')).not.toMatch(/private|919111111111|added_since/);
      ignored.mockRestore();
    });
  });

  describe('a person who stopped marketing messages', () => {
    it('gets no marketing template from that number and still gets an alert; resuming lifts it', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      expect(await send(instituteA, 'MARKETING')).toBe('SENT');

      await post(preference(own.numberId, 'stop', T0));
      await post(preference(own.numberId, 'stop', T0));

      expect(await send(instituteA, 'MARKETING')).toBe('opted_out');
      expect(await send(instituteA, 'UTILITY')).toBe('SENT');

      await post(preference(own.numberId, 'resume', T0 + 60));
      // A late repeat of the older choice does not undo the newer one.
      await post(preference(own.numberId, 'stop', T0));
      await post(preference(own.numberId, 'stop', T0 + 30));

      expect(await send(instituteA, 'MARKETING')).toBe('SENT');
      const { rows } = await superPool.query(
        'SELECT action, scope FROM messaging_opt_outs WHERE sender_id = $1 ORDER BY created_at',
        [own.id],
      );
      expect(rows).toEqual([
        { action: 'STOP', scope: 'MARKETING' },
        { action: 'STOP', scope: 'MARKETING' },
        { action: 'START', scope: 'MARKETING' },
      ]);
    });

    it('reads a choice without a usable time as made now, however often it changes', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const actions = async () =>
        (
          await superPool.query<{ action: string }>(
            'SELECT action FROM messaging_opt_outs WHERE sender_id = $1 ORDER BY id',
            [own.id],
          )
        ).rows.map(({ action }) => action);

      for (const [value, timestamp] of [
        ['stop', undefined],
        ['stop', 'soon'],
        ['resume', undefined],
        ['stop', undefined],
      ] as const) {
        await post(preference(own.numberId, value, timestamp));
      }

      expect(await actions()).toEqual(['STOP', 'START', 'STOP']);
      expect(await send(instituteA, 'MARKETING')).toBe('opted_out');
    });

    it('does not let a choice dated in the future outlast a later one', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });

      await post(preference(own.numberId, 'resume', 4_000_000_000));
      clock.at = minutesLater(5);
      await post(preference(own.numberId, 'stop', NOON.getTime() + 60_000));

      expect(await send(instituteA, 'MARKETING')).toBe('opted_out');
    });

    it("keeps the choice to that number: another sender's marketing still reaches them", async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      await addSender({ account: ACCOUNT_P });

      await post(preference(own.numberId, 'stop', T0));

      expect(await send(instituteB, 'MARKETING', person)).toBe('SENT');
    });

    it('is not lifted by START, and STOP still refuses everything', async () => {
      const own = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
      const inbound = (body: string) => ({
        entry: [
          {
            id: ACCOUNT_A,
            changes: [
              {
                field: 'messages',
                value: {
                  metadata: { phone_number_id: own.numberId },
                  messages: [
                    { id: randomUUID(), from: `91${phone}`, type: 'text', text: { body } },
                  ],
                },
              },
            ],
          },
        ],
      });
      await post(preference(own.numberId, 'stop', T0));
      await post(inbound('STOP'));
      expect(await send(instituteA, 'UTILITY')).toBe('opted_out');

      await post(inbound('START'));

      expect(await send(instituteA, 'UTILITY')).toBe('SENT');
      expect(await send(instituteA, 'MARKETING')).toBe('opted_out');
    });
  });

  it('an institute on a shared account reads what is about its own number or the whole account', async () => {
    const ofA = await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
    const ofB = await addSender({ account: ACCOUNT_A, tenantId: instituteB.tenantId });
    const alert = (kind: string, entity: Record<string, string>) =>
      entry(ACCOUNT_A, 'account_alerts', { ...entity, alert_info: { alert_type: kind } });
    const violation = (kind: string, phoneNumber?: string) =>
      entry(ACCOUNT_A, 'account_update', {
        event: kind,
        ...(phoneNumber ? { phone_number: phoneNumber } : {}),
      });
    const readAs = async (institute: TestInstitute) => {
      const rows = await withTenant(db, mkInstituteCtx(institute.tenantId, CTX), (tx) =>
        tx
          .select({ kind: messagingAccountEvents.kind })
          .from(messagingAccountEvents)
          .orderBy(messagingAccountEvents.kind),
      );
      return rows.map(({ kind }) => kind);
    };

    await post(violation('WHOLE_ACCOUNT'));
    await post(alert('WHOLE_BUSINESS', { entity_type: 'BUSINESS', entity_id: '1' }));
    await post(violation('UPDATE_A', ofA.display));
    await post(violation('UPDATE_B', ofB.display));
    await post(violation('UPDATE_ELSEWHERE', '+15550000000'));
    await post(alert('ALERT_A', { entity_type: 'PHONE_NUMBER', entity_id: ofA.numberId }));
    await post(alert('ALERT_B', { entity_type: 'PHONE_NUMBER', entity_id: ofB.numberId }));
    await post(alert('ALERT_ELSEWHERE', { entity_type: 'PHONE_NUMBER', entity_id: 'elsewhere' }));
    await post(quality(ACCOUNT_A, ofA.display, { event: 'QUALITY_A' }));
    await post(quality(ACCOUNT_A, ofB.display, { event: 'QUALITY_B' }));

    expect(await events()).toHaveLength(10);
    expect(await readAs(instituteA)).toEqual([
      'ALERT_A',
      'QUALITY_A',
      'UPDATE_A',
      'WHOLE_ACCOUNT',
      'WHOLE_BUSINESS',
    ]);
    expect(await readAs(instituteB)).toEqual([
      'ALERT_B',
      'QUALITY_B',
      'UPDATE_B',
      'WHOLE_ACCOUNT',
      'WHOLE_BUSINESS',
    ]);
  });

  it("an institute reads its own sender's account events and not another's", async () => {
    await addSender({ account: ACCOUNT_A, tenantId: instituteA.tenantId });
    await addSender({ account: ACCOUNT_P, tenantId: instituteB.tenantId });
    await post(entry(ACCOUNT_A, 'account_update', { event: 'ACCOUNT_VIOLATION' }));
    await post(entry(ACCOUNT_P, 'account_update', { event: 'ACCOUNT_VIOLATION' }));
    const readAs = (institute: TestInstitute) =>
      withTenant(db, mkInstituteCtx(institute.tenantId, CTX), (tx) =>
        tx
          .select({ account: messagingAccountEvents.providerAccountId })
          .from(messagingAccountEvents),
      );

    expect(await readAs(instituteA)).toEqual([{ account: ACCOUNT_A }]);
    expect(await readAs(instituteB)).toEqual([{ account: ACCOUNT_P }]);
  });
});
