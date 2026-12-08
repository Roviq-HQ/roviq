import { createHmac } from 'node:crypto';
import {
  ForbiddenException,
  Logger,
  NotFoundException,
  type RawBodyRequest,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createMock } from '@roviq/testing';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppCloud } from '../../delivery/whatsapp/whatsapp-cloud.ts';
import { Clock } from '../../delivery/whatsapp/whatsapp-route.ts';
import { MessagingAccountEvents } from '../../services/messaging-account-events.service.ts';
import { WhatsAppWebhookService } from '../../services/whatsapp-webhook.service.ts';
import { NotificationMetrics } from '../../telemetry/notification-metrics.ts';
import { WhatsAppWebhookController } from '../whatsapp-webhook.controller.ts';

const APP_SECRET = 'fake-app-secret';
const VERIFY_TOKEN = 'fake-verify-token';
const NUMBER_ID = 'fake-number-id-1';

const BODY = Buffer.from(
  JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'fake-account-1',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: NUMBER_ID },
              statuses: [{ id: 'wamid.fake-1', status: 'delivered', recipient_id: '919000000001' }],
            },
          },
        ],
      },
    ],
  }),
  'utf8',
);

const sign = (body: Buffer, secret = APP_SECRET) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

const request = (rawBody: Buffer | undefined) => createMock<RawBodyRequest<Request>>({ rawBody });

function cloud(provider: 'cloud' | 'log') {
  return new WhatsAppCloud(
    new ConfigService(
      provider === 'cloud'
        ? {
            NOTIFICATION_WHATSAPP_PROVIDER: 'cloud',
            WHATSAPP_API_BASE_URL: 'https://graph.example.test/v99.0',
            WHATSAPP_APP_SECRET: APP_SECRET,
            WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN,
            MESSAGING_ENCRYPTION_KEY: '0123456789abcdef'.repeat(4),
          }
        : { NOTIFICATION_WHATSAPP_PROVIDER: 'log' },
    ),
  );
}

describe('WhatsAppWebhookController', () => {
  let service: ReturnType<typeof createMock<WhatsAppWebhookService>>;
  let controller: WhatsAppWebhookController;
  let accounts: ReturnType<typeof createMock<MessagingAccountEvents>>;
  let metrics: ReturnType<typeof createMock<NotificationMetrics>>;
  const newController = (provider: 'cloud' | 'log') =>
    new WhatsAppWebhookController(cloud(provider), service, accounts, metrics, new Clock());

  beforeEach(() => {
    service = createMock<WhatsAppWebhookService>({
      handle: vi.fn().mockResolvedValue(undefined),
      handleTemplateEvents: vi.fn().mockResolvedValue(undefined),
      handlePreferences: vi.fn().mockResolvedValue(undefined),
    });
    accounts = createMock<MessagingAccountEvents>({
      handle: vi.fn().mockResolvedValue(undefined),
    });
    metrics = createMock<NotificationMetrics>();
    controller = newController('cloud');
  });

  describe('verify', () => {
    it('should echo the challenge for the right mode and token', () => {
      expect(controller.verify('subscribe', VERIFY_TOKEN, 'fake-challenge-123')).toBe(
        'fake-challenge-123',
      );
    });

    it('should not exist when the provider is not configured', () => {
      controller = newController('log');

      expect(() => controller.verify('subscribe', VERIFY_TOKEN, 'fake-challenge-123')).toThrow(
        NotFoundException,
      );
    });

    it.each([
      ['a wrong mode', 'unsubscribe', VERIFY_TOKEN, 'fake-challenge-123'],
      ['no mode', undefined, VERIFY_TOKEN, 'fake-challenge-123'],
      ['a wrong token', 'subscribe', 'another-fake-token', 'fake-challenge-123'],
      ['no token', 'subscribe', undefined, 'fake-challenge-123'],
      ['no challenge', 'subscribe', VERIFY_TOKEN, undefined],
      ['an empty challenge', 'subscribe', VERIFY_TOKEN, ''],
    ])('should refuse %s', (_case, mode, token, challenge) => {
      expect(() => controller.verify(mode, token, challenge)).toThrow(ForbiddenException);
    });
  });

  describe('receive', () => {
    it('should hand a correctly signed body to the service, parsed', async () => {
      await expect(controller.receive(request(BODY), sign(BODY))).resolves.toBe('ok');

      expect(service.handle).toHaveBeenCalledWith([
        {
          providerNumberId: NUMBER_ID,
          receipts: [
            {
              messageId: 'wamid.fake-1',
              status: 'delivered',
              recipientPhone: '+919000000001',
              providerUserId: null,
              providerErrorCode: null,
            },
          ],
          messages: [],
        },
      ]);
    });

    const signed = (changes: unknown[]) => {
      const body = Buffer.from(
        JSON.stringify({ entry: [{ id: 'fake-account-1', time: 1_748_454_394, changes }] }),
      );
      return controller.receive(request(body), sign(body));
    };

    it('should route each change by its field', async () => {
      await signed([
        { field: 'account_update', value: { event: 'ACCOUNT_DELETED' } },
        {
          field: 'user_preferences',
          value: {
            metadata: { phone_number_id: NUMBER_ID },
            user_preferences: [
              { wa_id: '919000000001', category: 'marketing_messages', value: 'stop' },
            ],
          },
        },
      ]);

      expect(accounts.handle).toHaveBeenCalledWith([
        expect.objectContaining({ providerAccountId: 'fake-account-1', kind: 'ACCOUNT_DELETED' }),
      ]);
      expect(service.handlePreferences).toHaveBeenCalledWith([
        expect.objectContaining({ providerNumberId: NUMBER_ID, action: 'STOP' }),
      ]);
      expect(metrics.webhookIgnored).not.toHaveBeenCalled();
    });

    it('should answer 200 to a field nothing handles, count it by a known name, and still handle the rest', async () => {
      const deliveryReport = JSON.parse(BODY.toString('utf8')).entry[0].changes[0];
      await expect(
        signed([
          { field: 'calls', value: 'a private call record' },
          { field: 'a_field_added_last_week', value: { secret: 'text' } },
          deliveryReport,
        ]),
      ).resolves.toBe('ok');

      expect(metrics.webhookIgnored.mock.calls).toEqual([['calls'], ['other']]);
      expect(service.handle).toHaveBeenCalledWith([
        expect.objectContaining({ providerNumberId: NUMBER_ID }),
      ]);
      expect(accounts.handle).toHaveBeenCalledWith([]);
    });

    it('should handle every field when one fails, and then answer 500', async () => {
      accounts.handle.mockRejectedValue(new Error('database down'));
      service.handle.mockRejectedValue(new AggregateError([new Error('a'), new Error('b')]));

      await expect(controller.receive(request(BODY), sign(BODY))).rejects.toMatchObject({
        errors: [{ message: 'database down' }, { message: 'a' }, { message: 'b' }],
      });

      expect(service.handle).toHaveBeenCalled();
      expect(service.handleTemplateEvents).toHaveBeenCalled();
      expect(service.handlePreferences).toHaveBeenCalled();
    });

    it('should count a handled field it cannot read, and log its name only', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      await expect(
        signed([
          { field: 'security', value: { note: 'a private note' } },
          { field: 'user_preferences', value: 'a private note' },
        ]),
      ).resolves.toBe('ok');

      expect(metrics.webhookIgnored.mock.calls).toEqual([['unparsed'], ['unparsed']]);
      expect(warn.mock.calls.flat().join(' ')).toMatch(/security.*user_preferences/);
      expect(warn.mock.calls.flat().join(' ')).not.toContain('private');
      warn.mockRestore();
    });

    it('should not exist when the provider is not configured', async () => {
      controller = newController('log');

      await expect(controller.receive(request(BODY), sign(BODY))).rejects.toThrow(
        NotFoundException,
      );
      expect(service.handle).not.toHaveBeenCalled();
    });

    it.each([
      ['no raw body', undefined, sign(BODY)],
      ['no signature', BODY, undefined],
      ['a signature with another secret', BODY, sign(BODY, 'another-fake-secret')],
      ['a signature of another body', BODY, sign(Buffer.from('{}'))],
    ])('should refuse a call with %s before reading it', async (_case, rawBody, signature) => {
      await expect(controller.receive(request(rawBody), signature)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(service.handle).not.toHaveBeenCalled();
      expect(service.handleTemplateEvents).not.toHaveBeenCalled();
    });

    it("should hand a signed template status event to the service with the entry's account", async () => {
      const body = Buffer.from(
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 'acct-1',
              changes: [
                {
                  field: 'message_template_status_update',
                  value: {
                    event: 'APPROVED',
                    message_template_name: 'attendance_absent_v1',
                    message_template_language: 'en',
                  },
                },
              ],
            },
          ],
        }),
        'utf8',
      );

      await expect(controller.receive(request(body), sign(body))).resolves.toBe('ok');

      expect(service.handleTemplateEvents).toHaveBeenCalledWith([
        expect.objectContaining({
          providerAccountId: 'acct-1',
          name: 'attendance_absent_v1',
          change: expect.objectContaining({ status: 'APPROVED' }),
        }),
      ]);
    });

    it('should ignore a correctly signed body that is not JSON', async () => {
      const text = Buffer.from('not json', 'utf8');

      await expect(controller.receive(request(text), sign(text))).resolves.toBe('ignored');
      expect(service.handle).not.toHaveBeenCalled();
    });

    it('should let a service error propagate so the provider sends again', async () => {
      service.handle.mockRejectedValue(new Error('connection terminated'));

      await expect(controller.receive(request(BODY), sign(BODY))).rejects.toThrow(
        'connection terminated',
      );
    });
  });
});
