import { createMock } from '@roviq/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessagingSenderRepository } from '../../../repositories/messaging-sender.repository.ts';
import { MessagingTemplateRepository } from '../../../repositories/messaging-template.repository.ts';
import { RecipientReadRepository } from '../../../repositories/recipient-read.repository.ts';
import type { MessagingSenderRecord } from '../../../repositories/types.ts';
import { TemplateSendability } from '../template-sendability.ts';
import { CAP_RETRY_MS, Clock, WhatsAppRoute } from '../whatsapp-route.ts';

const TENANT = '019a0000-0000-7000-8000-000000000001';
// 22:30 in India: inside quiet hours there.
const IST_NIGHT = new Date('2026-11-23T17:00:00.000Z');
// 11:30 in India, 06:00 in London.
const IST_MORNING = new Date('2026-11-23T06:00:00.000Z');
const IST_QUIET_END = new Date('2026-11-24T01:30:00.000Z');

const PLATFORM_SENDER: MessagingSenderRecord = {
  id: 'sender-platform',
  scope: 'platform',
  tenantId: null,
  status: 'ACTIVE',
  providerNumberId: 'fake-number-id-1',
  providerAccountId: 'acct-1',
  dailyCap: 100,
  instituteDailyCap: 10,
  providerDailyLimit: null,
  messagesPerSecond: 10,
  accessTokenEncrypted: Buffer.from('fake-encrypted-token'),
};

const INSTITUTE_SENDER: MessagingSenderRecord = {
  ...PLATFORM_SENDER,
  id: 'sender-institute',
  scope: 'institute',
  tenantId: TENANT,
};

const APPROVED_ROW = {
  providerAccountId: 'acct-1',
  name: 'attendance_absent_v2',
  language: 'en',
  declaredCategory: 'UTILITY' as const,
  approvedCategory: 'UTILITY' as const,
  contentHash: 'h',
  providerTemplateId: 't-1',
  status: 'APPROVED' as const,
  rejectedReason: null,
  quality: null,
  suggestedCategory: null,
  outOfStep: false,
};

describe('WhatsAppRoute', () => {
  let senders: ReturnType<typeof createMock<MessagingSenderRepository>>;
  let recipients: ReturnType<typeof createMock<RecipientReadRepository>>;
  let clock: Clock;
  let route: WhatsAppRoute;
  let templateRows: ReturnType<typeof createMock<MessagingTemplateRepository>>;

  const setNow = (at: Date) => vi.spyOn(clock, 'now').mockReturnValue(at);

  beforeEach(() => {
    senders = createMock<MessagingSenderRepository>({
      resolveForAudience: vi.fn().mockResolvedValue(INSTITUTE_SENDER),
      findActivePlatform: vi.fn().mockResolvedValue(null),
      isOptedOut: vi.fn().mockResolvedValue(false),
      countSentSince: vi.fn().mockResolvedValue({ total: 0, forTenant: 0 }),
      setStatusFrom: vi.fn().mockResolvedValue(true),
    });
    recipients = createMock<RecipientReadRepository>({
      findInstituteTimezone: vi.fn().mockResolvedValue('Asia/Kolkata'),
    });
    clock = new Clock();
    setNow(IST_NIGHT);
    templateRows = createMock<MessagingTemplateRepository>({
      find: vi.fn().mockResolvedValue(APPROVED_ROW),
    });
    route = new WhatsAppRoute(senders, recipients, clock, new TemplateSendability(templateRows));
  });

  describe('resolveSender', () => {
    it.each([TENANT, null])('should ask for the active cloud sender of %s', async (tenantId) => {
      await expect(route.resolveSender(tenantId)).resolves.toEqual(INSTITUTE_SENDER);

      expect(senders.resolveForAudience).toHaveBeenCalledWith(
        tenantId,
        'WHATSAPP',
        'whatsapp_cloud',
      );
    });
  });

  describe('fallbackFor', () => {
    it("should give the platform's active sender when the institute's own failed", async () => {
      senders.findActivePlatform.mockResolvedValue(PLATFORM_SENDER);

      await expect(route.fallbackFor(INSTITUTE_SENDER)).resolves.toEqual(PLATFORM_SENDER);

      expect(senders.findActivePlatform).toHaveBeenCalledWith('WHATSAPP', 'whatsapp_cloud');
    });

    it("should give none when the platform's sender is the one that failed", async () => {
      senders.findActivePlatform.mockResolvedValue(PLATFORM_SENDER);

      await expect(route.fallbackFor(PLATFORM_SENDER)).resolves.toBeNull();

      expect(senders.findActivePlatform).not.toHaveBeenCalled();
    });

    it('should give none when there is no active platform sender', async () => {
      senders.findActivePlatform.mockResolvedValue(null);

      await expect(route.fallbackFor(INSTITUTE_SENDER)).resolves.toBeNull();
    });

    it('should never give back the same row', async () => {
      senders.findActivePlatform.mockResolvedValue({ ...PLATFORM_SENDER, id: INSTITUTE_SENDER.id });

      await expect(route.fallbackFor(INSTITUTE_SENDER)).resolves.toBeNull();
    });
  });

  describe('optedOut', () => {
    const template = (category: 'UTILITY' | 'MARKETING') => ({
      name: 'attendance_absent_v2',
      languageCode: 'en' as const,
      category,
      bodyVariables: [],
      buttonPath: 'x',
    });

    it.each([
      ['a utility template', template('UTILITY'), false],
      ['a marketing template', template('MARKETING'), true],
      ['no template', null, false],
    ])('should ask by the sender id and the phone, for %s', async (_case, sent, marketing) => {
      senders.isOptedOut.mockResolvedValue(true);

      await expect(route.optedOut(INSTITUTE_SENDER, '+919000000001', sent)).resolves.toBe(true);

      expect(senders.isOptedOut).toHaveBeenCalledWith('sender-institute', '+919000000001', {
        marketing,
      });
    });
  });

  describe('optedOut for a code', () => {
    it('should send a code the person asked for to a number that sent STOP', async () => {
      senders.isOptedOut.mockResolvedValue(true);

      await expect(
        route.optedOut(INSTITUTE_SENDER, '+919000000001', {
          name: 'sign_in_code_v1',
          languageCode: 'en',
          category: 'AUTHENTICATION',
          bodyVariables: ['482913'],
          buttonPath: '482913',
        }),
      ).resolves.toBe(false);

      expect(senders.isOptedOut).not.toHaveBeenCalled();
    });
  });

  describe('quietUntil', () => {
    it('should let a critical message go at night without reading the timezone', async () => {
      await expect(route.quietUntil(TENANT, true)).resolves.toBeNull();

      expect(recipients.findInstituteTimezone).not.toHaveBeenCalled();
    });

    it('should hold a non-critical message until quiet hours end in the institute timezone', async () => {
      await expect(route.quietUntil(TENANT, false)).resolves.toEqual(IST_QUIET_END);

      expect(recipients.findInstituteTimezone).toHaveBeenCalledWith(TENANT);
    });

    it('should let a non-critical message go outside quiet hours', async () => {
      setNow(IST_MORNING);

      await expect(route.quietUntil(TENANT, false)).resolves.toBeNull();
    });

    it('should use the institute own timezone', async () => {
      recipients.findInstituteTimezone.mockResolvedValue('Europe/London');
      setNow(IST_MORNING);

      await expect(route.quietUntil(TENANT, false)).resolves.toEqual(
        new Date('2026-11-23T07:00:00.000Z'),
      );
    });

    it('should use Asia/Kolkata without an institute', async () => {
      await expect(route.quietUntil(null, false)).resolves.toEqual(IST_QUIET_END);

      expect(recipients.findInstituteTimezone).not.toHaveBeenCalled();
    });

    it('should use Asia/Kolkata for an institute without a stored timezone', async () => {
      recipients.findInstituteTimezone.mockResolvedValue(null);

      await expect(route.quietUntil(TENANT, false)).resolves.toEqual(IST_QUIET_END);
    });

    it('should fall back to Asia/Kolkata for a timezone the runtime does not know', async () => {
      recipients.findInstituteTimezone.mockResolvedValue('Mars/Olympus_Mons');

      await expect(route.quietUntil(TENANT, false)).resolves.toEqual(IST_QUIET_END);
    });
  });

  describe("capacity under the provider's limit", () => {
    it.each([
      ['a lower one counts', 100, 40, 40, 'over'],
      ['one message under it', 100, 40, 39, 'ok'],
      ['a higher one does not raise the cap', 100, 1000, 100, 'over'],
      ['none, or unlimited', 100, null, 99, 'ok'],
    ])('%s', async (_case, dailyCap, providerDailyLimit, total, expected) => {
      senders.countSentSince.mockResolvedValue({ total, forTenant: 0 });

      await expect(
        route.capacity({ ...INSTITUTE_SENDER, dailyCap, providerDailyLimit }, TENANT, false),
      ).resolves.toBe(expected);
    });
  });

  describe('capacity', () => {
    it('should count the last 24 hours from the clock', async () => {
      await route.capacity(INSTITUTE_SENDER, TENANT, false);

      expect(senders.countSentSince).toHaveBeenCalledWith(
        'sender-institute',
        new Date('2026-11-22T17:00:00.000Z'),
        TENANT,
      );
    });

    it('should be ok under the cap', async () => {
      senders.countSentSince.mockResolvedValue({ total: 99, forTenant: 99 });

      await expect(route.capacity(INSTITUTE_SENDER, TENANT, false)).resolves.toBe('ok');
    });

    it('should skip a non-critical message at the cap', async () => {
      senders.countSentSince.mockResolvedValue({ total: 100, forTenant: 0 });

      await expect(route.capacity(INSTITUTE_SENDER, TENANT, false)).resolves.toBe('over');
    });

    it('should hold a critical message at the cap for the retry interval', async () => {
      senders.countSentSince.mockResolvedValue({ total: 100, forTenant: 0 });

      await expect(route.capacity(INSTITUTE_SENDER, TENANT, true)).resolves.toEqual({
        deferUntil: new Date(IST_NIGHT.getTime() + CAP_RETRY_MS),
      });
    });

    it('should apply the institute share on the platform sender', async () => {
      senders.countSentSince.mockResolvedValue({ total: 50, forTenant: 10 });

      await expect(route.capacity(PLATFORM_SENDER, TENANT, false)).resolves.toBe('over');
    });

    it('should hold a critical message over the institute share', async () => {
      senders.countSentSince.mockResolvedValue({ total: 50, forTenant: 10 });

      await expect(route.capacity(PLATFORM_SENDER, TENANT, true)).resolves.toEqual({
        deferUntil: new Date(IST_NIGHT.getTime() + CAP_RETRY_MS),
      });
    });

    it('should be ok one message under the institute share', async () => {
      senders.countSentSince.mockResolvedValue({ total: 50, forTenant: 9 });

      await expect(route.capacity(PLATFORM_SENDER, TENANT, false)).resolves.toBe('ok');
    });

    it.each([
      ['an institute sender', INSTITUTE_SENDER, TENANT],
      [
        'a platform sender without a share',
        { ...PLATFORM_SENDER, instituteDailyCap: null },
        TENANT,
      ],
      ['a message without an institute', PLATFORM_SENDER, null],
    ])('should not apply an institute share to %s', async (_case, sender, tenantId) => {
      senders.countSentSince.mockResolvedValue({ total: 50, forTenant: 50 });

      await expect(route.capacity(sender, tenantId, false)).resolves.toBe('ok');
    });
  });

  describe('block', () => {
    it('should move an active sender to BLOCKED as the system', async () => {
      await expect(route.block(INSTITUTE_SENDER)).resolves.toBe(true);

      expect(senders.setStatusFrom).toHaveBeenCalledWith('sender-institute', 'ACTIVE', 'BLOCKED');
    });

    it.each(['BLOCKED', 'PAUSED'] as const)('should leave a %s sender as it is', async (status) => {
      await expect(route.block({ ...INSTITUTE_SENDER, status })).resolves.toBe(false);

      expect(senders.setStatusFrom).not.toHaveBeenCalled();
    });

    it('should answer false when the sender changed meanwhile', async () => {
      senders.setStatusFrom.mockResolvedValue(false);

      await expect(route.block(PLATFORM_SENDER)).resolves.toBe(false);
    });
  });
});
