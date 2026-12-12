/**
 * #698: a test institute's messages (`institutes.is_demo`) reach only the allow-list. Against the
 * real database: on every channel an allowed address is sent, any other is recorded SKIPPED with
 * `sandbox_not_allowed` and its provider is never called; a sign-in code (a message of no
 * institute) to a person of the test institute follows the same rule; a real institute's
 * messages to addresses off the list are sent as before.
 */
import { randomUUID } from 'node:crypto';
import type { NotificationChannel } from '@roviq/common-types';
import {
  createDrizzleDb,
  type DrizzleDB,
  deviceTokens,
  institutes,
  mkAdminCtx,
  notificationDeliveries,
  phoneNumbers,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import {
  createTestInstitute,
  createTestTeacher,
  type TestInstitute,
  type TestTeacher,
} from '@roviq/testing/integration';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RecipientAllowList } from '../config/sandbox-allow-list.ts';
import type { ChannelAdapter, ChannelMessage } from '../delivery/adapters/channel-adapter.ts';
import { ChannelAdapters } from '../delivery/adapters/channel-adapters.ts';
import { type ChannelAttempt, ChannelSender } from '../delivery/channel-sender.ts';
import { GuardianConsentGate } from '../delivery/consent-gate.ts';
import { SandboxGate } from '../delivery/sandbox-gate.ts';
import { TemplateSendability } from '../delivery/whatsapp/template-sendability.ts';
import { Clock, WhatsAppRoute } from '../delivery/whatsapp/whatsapp-route.ts';
import { ConsentReadDrizzleRepository } from '../repositories/consent-read.drizzle-repository.ts';
import { ContactReadDrizzleRepository } from '../repositories/contact-read.drizzle-repository.ts';
import { MessagingSenderDrizzleRepository } from '../repositories/messaging-sender.drizzle-repository.ts';
import { MessagingTemplateDrizzleRepository } from '../repositories/messaging-template.drizzle-repository.ts';
import { NotificationWriteDrizzleRepository } from '../repositories/notification-write.drizzle-repository.ts';
import { RecipientReadDrizzleRepository } from '../repositories/recipient-read.drizzle-repository.ts';
import type { Audience } from '../repositories/types.ts';
import { NotificationMetrics } from '../telemetry/notification-metrics.ts';
import { noDeliveryLimits } from './delivery-limits.ts';

const CTX = 'test:sandbox-delivery';
const BY = { createdBy: SYSTEM_USER_ID, updatedBy: SYSTEM_USER_ID };
const RUN = randomUUID().slice(0, 8);
const CHANNELS: NotificationChannel[] = ['EMAIL', 'SMS', 'WHATSAPP', 'PUSH'];

class RecordingAdapter implements ChannelAdapter {
  readonly provider = 'recording';
  readonly sent: ChannelMessage[] = [];

  constructor(readonly channel: NotificationChannel) {}

  async send(message: ChannelMessage) {
    this.sent.push(message);
    return { providerMessageId: `recording-${this.sent.length}` };
  }
}

/** A distinct made-up mobile number per person and run. */
let phoneSeq = 0;
function nextPhone(): { countryCode: string; number: string; e164: string } {
  phoneSeq += 1;
  const number = `9${String(Number.parseInt(RUN.slice(0, 6), 16) % 1_000_000).padStart(6, '0')}${String(phoneSeq).padStart(3, '0')}`;
  return { countryCode: '+91', number, e164: `+91${number}` };
}

describe('allow-list of a test institute', () => {
  let pool: pg.Pool;
  let db: DrizzleDB;
  let sandbox: TestInstitute;
  let real: TestInstitute;
  /** On the allow-list by phone and e-mail. */
  let team: TestTeacher & { phone: string; email: string };
  /** A made-up person of the test institute. */
  let madeUp: TestTeacher & { phone: string; email: string };
  /** A person of the real institute, off the allow-list. */
  let realPerson: TestTeacher & { phone: string; email: string };
  let adapters: Record<NotificationChannel, RecordingAdapter>;
  let sender: ChannelSender;

  async function person(tenantId: string) {
    const teacher = await createTestTeacher(db, tenantId);
    const phone = nextPhone();
    await withAdmin(db, mkAdminCtx(CTX), async (tx) => {
      await tx.insert(phoneNumbers).values({
        ...BY,
        userId: teacher.userId,
        isPrimary: true,
        countryCode: phone.countryCode,
        number: phone.number,
      });
      await tx.insert(deviceTokens).values({
        ...BY,
        userId: teacher.userId,
        token: `device-${RUN}-${teacher.userId}`,
        platform: 'ANDROID',
      });
    });
    return { ...teacher, phone: phone.e164, email: `${teacher.username}@test.local` };
  }

  const institute = (tenantId: string): Audience => ({
    scope: 'institute',
    tenantId,
    resellerId: null,
  });
  const PLATFORM: Audience = { scope: 'platform', tenantId: null, resellerId: null };

  function attempt(
    channel: NotificationChannel,
    audience: Audience,
    recipientUserId: string,
    address: ChannelAttempt['address'] = 'lookup',
  ): ChannelAttempt {
    return {
      type: 'FEE_REMINDER',
      channel,
      audience,
      recipientUserId,
      notificationId: null,
      flowId: null,
      channelEnabled: true,
      critical: true,
      digest: false,
      deferrable: false,
      attempt: 1,
      address,
      data: {},
      compose: () => ({ subject: 'Fee reminder', body: 'A fee is due.' }),
    };
  }

  async function deliveries(userId: string) {
    return withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .select({
          channel: notificationDeliveries.channel,
          status: notificationDeliveries.status,
          skipReason: notificationDeliveries.skipReason,
          provider: notificationDeliveries.provider,
          scope: notificationDeliveries.scope,
        })
        .from(notificationDeliveries)
        .where(eq(notificationDeliveries.recipientUserId, userId))
        .orderBy(notificationDeliveries.id),
    );
  }

  beforeAll(async () => {
    pool = new pg.Pool({
      connectionString:
        process.env.DATABASE_URL_TEST ??
        'postgresql://roviq_pooler:roviq_pooler_dev@localhost:5434/roviq_test',
    });
    db = createDrizzleDb(pool);
    sandbox = await createTestInstitute(db);
    real = await createTestInstitute(db);
    await withAdmin(db, mkAdminCtx(CTX), (tx) =>
      tx
        .update(institutes)
        .set({ isDemo: true, updatedBy: SYSTEM_USER_ID })
        .where(eq(institutes.id, sandbox.tenantId)),
    );
    team = await person(sandbox.tenantId);
    madeUp = await person(sandbox.tenantId);
    realPerson = await person(real.tenantId);
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(() => {
    adapters = {
      EMAIL: new RecordingAdapter('EMAIL'),
      SMS: new RecordingAdapter('SMS'),
      WHATSAPP: new RecordingAdapter('WHATSAPP'),
      PUSH: new RecordingAdapter('PUSH'),
    };
    const contacts = new ContactReadDrizzleRepository(db);
    sender = new ChannelSender(
      new ChannelAdapters(Object.values(adapters)),
      new GuardianConsentGate(new ConsentReadDrizzleRepository(db)),
      contacts,
      new NotificationWriteDrizzleRepository(db),
      new WhatsAppRoute(
        new MessagingSenderDrizzleRepository(db),
        new RecipientReadDrizzleRepository(db),
        new Clock(),
        new TemplateSendability(new MessagingTemplateDrizzleRepository(db)),
      ),
      new NotificationMetrics(),
      ...noDeliveryLimits(),
      new SandboxGate(new RecipientAllowList([team.phone], [team.email]), contacts),
    );
  });

  it.each(CHANNELS)(
    'should send %s of the test institute to an allowed person',
    async (channel) => {
      const outcome = await sender.attempt(
        attempt(channel, institute(sandbox.tenantId), team.userId),
      );

      expect(outcome.status).toBe('SENT');
      expect(adapters[channel].sent).toHaveLength(1);
    },
  );

  it.each(CHANNELS)(
    'should record %s of the test institute to a made-up person as SKIPPED and call no provider',
    async (channel) => {
      const outcome = await sender.attempt(
        attempt(channel, institute(sandbox.tenantId), madeUp.userId),
      );

      expect(outcome).toEqual({
        status: 'SKIPPED',
        provider: null,
        skipReason: 'sandbox_not_allowed',
      });
      for (const adapter of Object.values(adapters)) expect(adapter.sent).toEqual([]);
      const rows = await deliveries(madeUp.userId);
      expect(rows.filter((row) => row.channel === channel)).toEqual([
        {
          channel,
          status: 'SKIPPED',
          skipReason: 'sandbox_not_allowed',
          provider: null,
          scope: 'institute',
        },
      ]);
    },
  );

  it.each(CHANNELS)(
    'should send %s of a real institute to an address that is on no allow-list',
    async (channel) => {
      const outcome = await sender.attempt(
        attempt(channel, institute(real.tenantId), realPerson.userId),
      );

      expect(outcome.status).toBe('SENT');
      expect(adapters[channel].sent).toHaveLength(1);
    },
  );

  it('should hold a sign-in code for a person of the test institute unless the number is allowed', async () => {
    const madeUpCode = await sender.attempt(
      attempt('WHATSAPP', PLATFORM, madeUp.userId, { given: madeUp.phone }),
    );
    const teamCode = await sender.attempt(
      attempt('WHATSAPP', PLATFORM, team.userId, { given: team.phone }),
    );
    const realCode = await sender.attempt(
      attempt('WHATSAPP', PLATFORM, realPerson.userId, { given: realPerson.phone }),
    );

    expect(madeUpCode).toEqual({
      status: 'SKIPPED',
      provider: null,
      skipReason: 'sandbox_not_allowed',
    });
    expect(teamCode.status).toBe('SENT');
    expect(realCode.status).toBe('SENT');
    expect(adapters.WHATSAPP.sent.map((message) => message.to)).toEqual([
      [team.phone],
      [realPerson.phone],
    ]);
    const rows = await deliveries(madeUp.userId);
    expect(rows.filter((row) => row.scope === 'platform')).toEqual([
      {
        channel: 'WHATSAPP',
        status: 'SKIPPED',
        skipReason: 'sandbox_not_allowed',
        provider: null,
        scope: 'platform',
      },
    ]);
  });

  it('should deliver nothing of the test institute when the allow-list is empty', async () => {
    const contacts = new ContactReadDrizzleRepository(db);
    const closed = new ChannelSender(
      new ChannelAdapters([adapters.EMAIL]),
      new GuardianConsentGate(new ConsentReadDrizzleRepository(db)),
      contacts,
      new NotificationWriteDrizzleRepository(db),
      new WhatsAppRoute(
        new MessagingSenderDrizzleRepository(db),
        new RecipientReadDrizzleRepository(db),
        new Clock(),
        new TemplateSendability(new MessagingTemplateDrizzleRepository(db)),
      ),
      new NotificationMetrics(),
      ...noDeliveryLimits(),
      new SandboxGate(new RecipientAllowList([], []), contacts),
    );

    const outcome = await closed.attempt(
      attempt('EMAIL', institute(sandbox.tenantId), team.userId),
    );

    expect(outcome).toMatchObject({ status: 'SKIPPED', skipReason: 'sandbox_not_allowed' });
    expect(adapters.EMAIL.sent).toEqual([]);
  });
});
