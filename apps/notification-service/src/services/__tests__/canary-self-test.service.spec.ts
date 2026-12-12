import { ConfigService } from '@nestjs/config';
import type { EventBusService } from '@roviq/event-bus';
import { EVENT_PATTERNS } from '@roviq/nats-jetstream';
import { createMock } from '@roviq/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ChannelSender } from '../../delivery/channel-sender.ts';
import type { CanaryReadRepository } from '../../repositories/canary-read.repository.ts';
import { NotificationMetrics } from '../../telemetry/notification-metrics.ts';
import { CanarySelfTest } from '../canary-self-test.service.ts';
import { DeliveryCanary } from '../delivery-canary.service.ts';

const USER = '019a0000-0000-7000-8000-0000000000aa';

function build(env: Record<string, string>) {
  const canary = new DeliveryCanary(
    new ConfigService(env),
    createMock<ChannelSender>(),
    createMock<CanaryReadRepository>(),
    new NotificationMetrics(),
  );
  const emit = vi.fn<EventBusService['emit']>();
  return { selfTest: new CanarySelfTest(canary, createMock<EventBusService>({ emit })), emit };
}

const WHATSAPP = {
  NOTIFICATION_CANARY_CHANNELS: 'EMAIL,WHATSAPP',
  NOTIFICATION_CANARY_USER_ID: USER,
  NOTIFICATION_CANARY_EMAIL: 'canary@roviq.test',
  NOTIFICATION_CANARY_PHONE: '+919800000001',
};

describe('CanarySelfTest', () => {
  it('should ask for one WhatsApp canary on the canary request subject', () => {
    const { selfTest, emit } = build(WHATSAPP);

    selfTest.request();

    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(EVENT_PATTERNS.NOTIFICATION.CANARY_REQUESTED, {
      channel: 'WHATSAPP',
      requestedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      tenantId: null,
    });
  });

  it.each([
    ['the canary is off', {}],
    ['WhatsApp is not among its channels', { ...WHATSAPP, NOTIFICATION_CANARY_CHANNELS: 'EMAIL' }],
  ])('should ask for nothing when %s', (_case, env) => {
    const { selfTest, emit } = build(env);

    selfTest.request();
    selfTest.templateApproved('sign_in_code_v1');

    expect(emit).not.toHaveBeenCalled();
  });

  it('should ask when a canary template is approved, and not for any other template', () => {
    const { selfTest, emit } = build(WHATSAPP);

    selfTest.templateApproved('attendance_absent_v2');
    expect(emit).not.toHaveBeenCalled();

    selfTest.templateApproved('sign_in_code_v1');
    selfTest.templateApproved('delivery_canary_v3');
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it('should not throw when the request cannot be published', () => {
    const { selfTest, emit } = build(WHATSAPP);
    emit.mockImplementation(() => {
      throw new Error('stream down');
    });

    expect(() => selfTest.request()).not.toThrow();
  });
});
