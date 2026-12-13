import { randomInt } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessageTemplateCategory, type NotificationChannel } from '@roviq/common-types';
import { canaryExpectedSince } from '@roviq/notifications';
import {
  type CanarySettings,
  type CanaryWhatsAppCategory,
  canarySettingsOf,
} from '../config/canary-settings.ts';
import type { NotificationEnv } from '../config/env.validation.ts';
import { type AttemptOutcome, ChannelSender } from '../delivery/channel-sender.ts';
import { RECIPIENT_GAP_MS } from '../delivery/rate/sender-rate-limiter.ts';
import { smsDraftForCanary } from '../delivery/sms/sms-templates.ts';
import { toCodeTemplateSend, toTemplateSend } from '../delivery/whatsapp/whatsapp-template.ts';
import { CanaryReadRepository } from '../repositories/canary-read.repository.ts';
import { NotificationMetrics } from '../telemetry/notification-metrics.ts';
import {
  type DeliveryCanaryParams,
  deliveryCanaryWhatsApp,
} from '../types/delivery-canary.type.ts';
import { PLATFORM_TYPES } from '../types/registry.ts';
import { signInCodeWhatsApp } from '../types/secret.types.ts';
import { PLATFORM_AUDIENCE } from './recipient-resolver.service.ts';

/**
 * Time between the starts of two WhatsApp canaries to the one number: the sender's per-person
 * gap, and a margin for the reads the sender makes before it takes its token.
 */
export const CANARY_CATEGORY_SPACING_MS = RECIPIENT_GAP_MS + 1_000;

/**
 * Sends the platform's scheduled test message (ROV-329) through the same sender as every
 * message, and keeps `notification.canary.last_success` per channel. The canary is critical
 * with a given address, like a secret type: consent and quiet hours do not apply to the
 * platform's own address, and over a sender's cap it is skipped rather than held. On WhatsApp it
 * sends one message per configured template category (#689): a category the provider accepts and
 * never delivers shows in `notification.canary.last_delivered`, which only a delivery report moves.
 */
@Injectable()
export class DeliveryCanary implements OnApplicationBootstrap {
  private readonly logger = new Logger(DeliveryCanary.name);
  readonly settings: CanarySettings | null;

  constructor(
    config: ConfigService<NotificationEnv, true>,
    private readonly sender: ChannelSender,
    private readonly canaries: CanaryReadRepository,
    private readonly metrics: NotificationMetrics,
  ) {
    this.settings = canarySettingsOf({
      NOTIFICATION_CANARY_CHANNELS: config.get('NOTIFICATION_CANARY_CHANNELS', { infer: true }),
      NOTIFICATION_CANARY_USER_ID: config.get('NOTIFICATION_CANARY_USER_ID', { infer: true }),
      NOTIFICATION_CANARY_EMAIL: config.get('NOTIFICATION_CANARY_EMAIL', { infer: true }),
      NOTIFICATION_CANARY_PHONE: config.get('NOTIFICATION_CANARY_PHONE', { infer: true }),
      NOTIFICATION_CANARY_WHATSAPP_CATEGORIES: config.get(
        'NOTIFICATION_CANARY_WHATSAPP_CATEGORIES',
        { infer: true },
      ),
      NOTIFICATION_CANARY_WINDOWS: config.get('NOTIFICATION_CANARY_WINDOWS', { infer: true }),
      NOTIFICATION_CANARY_DAYS: config.get('NOTIFICATION_CANARY_DAYS', { infer: true }),
      NOTIFICATION_CANARY_TIME_ZONE: config.get('NOTIFICATION_CANARY_TIME_ZONE', { infer: true }),
    });
  }

  /**
   * A gauge is lost on restart: it starts from the latest SENT row of each channel, or from
   * now for a channel never sent, so its alert waits one full window before it fires.
   */
  async onApplicationBootstrap(): Promise<void> {
    const settings = this.settings;
    if (settings === null) return;
    this.metrics.canaryExpects(settings.channels, (now) =>
      canaryExpectedSince(settings.timetable, now),
    );
    const startedAt = new Date();
    let latest = new Map<NotificationChannel, Date>();
    try {
      const rows = await this.canaries.latestSentPerChannel();
      latest = new Map(rows.map((row) => [row.channel, row.sentAt]));
    } catch (err) {
      this.logger.error({ err }, 'Could not read the last canary successes; counting from now');
    }
    for (const channel of settings.channels) {
      this.metrics.canarySucceeded(channel, latest.get(channel) ?? startedAt);
    }
    // Delivered canaries are seeded only where one exists: a category never delivered has no
    // sample, and a rule on its absence fires, which is the point.
    try {
      for (const row of await this.canaries.latestDeliveredPerCategory()) {
        this.metrics.canaryDeliveredAt(row.channel, row.category, row.deliveredAt);
      }
    } catch (err) {
      this.logger.error({ err }, 'Could not read the last delivered canaries');
    }
  }

  /**
   * Null when this instance has no canary for the channel: nothing is sent. On WhatsApp one
   * message goes per configured category, and the first one's outcome is returned. They are
   * spaced by `CANARY_CATEGORY_SPACING_MS`, so the per-person gap never holds the next one.
   */
  async send(channel: NotificationChannel, requestedAt: string): Promise<AttemptOutcome | null> {
    const settings = this.settings;
    if (settings === null || !settings.channels.includes(channel)) {
      this.logger.warn(`Canary for ${channel} requested, but it is not configured here; skipped`);
      return null;
    }
    if (channel !== 'WHATSAPP') return this.sendOne(settings, channel, requestedAt, null);
    let first: AttemptOutcome | null = null;
    let previousStart: number | null = null;
    for (const category of settings.whatsappCategories) {
      if (previousStart !== null) {
        const wait = previousStart + CANARY_CATEGORY_SPACING_MS - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      }
      previousStart = Date.now();
      const outcome = await this.sendOne(settings, channel, requestedAt, category);
      first ??= outcome;
    }
    return first;
  }

  private async sendOne(
    settings: CanarySettings,
    channel: NotificationChannel,
    requestedAt: string,
    category: CanaryWhatsAppCategory | null,
  ): Promise<AttemptOutcome> {
    const params: DeliveryCanaryParams = { requestedAt };
    // The sign-in code template with a made-up code: it opens nothing, no account holds it.
    const code =
      category === MessageTemplateCategory.AUTHENTICATION
        ? String(randomInt(0, 1_000_000)).padStart(6, '0')
        : null;
    const type = PLATFORM_TYPES.DELIVERY_CANARY;
    const outcome = await this.sender.attempt({
      type: type.key,
      channel,
      audience: PLATFORM_AUDIENCE,
      recipientUserId: settings.userId,
      notificationId: null,
      flowId: null,
      channelEnabled: true,
      critical: true,
      digest: false,
      deferrable: false,
      attempt: 1,
      address: addressOf(settings, channel),
      data: {},
      compose: (locale) => type.outsideCopy(params, channel, locale),
      template: (locale) =>
        code === null
          ? toTemplateSend(deliveryCanaryWhatsApp, params, locale)
          : toCodeTemplateSend(signInCodeWhatsApp, { code }, locale),
      sms: (locale) => smsDraftForCanary(params, locale),
    });
    if (outcome.status === 'SENT') {
      this.metrics.canarySucceeded(channel, new Date());
    } else {
      const why =
        outcome.status === 'FAILED'
          ? outcome.errorCode
          : outcome.status === 'SKIPPED'
            ? outcome.skipReason
            : outcome.reason;
      this.logger.warn(
        `Canary on ${channel}${category === null ? '' : ` (${category})`} was not sent: ${outcome.status} ${why}`,
      );
    }
    return outcome;
  }
}

function addressOf(
  settings: CanarySettings,
  channel: NotificationChannel,
): 'lookup' | { given: string | null } {
  switch (channel) {
    case 'EMAIL':
      return { given: settings.email };
    case 'SMS':
    case 'WHATSAPP':
      return { given: settings.phone };
    case 'PUSH':
      return 'lookup';
  }
}
