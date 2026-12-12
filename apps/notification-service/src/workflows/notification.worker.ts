import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DrizzleDB } from '@roviq/database';
import { EventBusService } from '@roviq/event-bus';
import { EMBEDDED_WORKER_RESTART_DELAY_MS, EmbeddedTemporalWorker } from '@roviq/temporal';
import { Client, Connection } from '@temporalio/client';
import { RecipientAllowList } from '../config/sandbox-allow-list.ts';
import { ChannelAdapters } from '../delivery/adapters/channel-adapters.ts';
import { ChannelSender } from '../delivery/channel-sender.ts';
import { ConsentGate } from '../delivery/consent-gate.ts';
import { ProviderBreaker } from '../delivery/rate/provider-breaker.ts';
import { SenderRateLimiter } from '../delivery/rate/sender-rate-limiter.ts';
import { SandboxGate } from '../delivery/sandbox-gate.ts';
import { SenderUsageAlerts } from '../delivery/whatsapp/sender-usage-alerts.ts';
import { TemplateSendability } from '../delivery/whatsapp/template-sendability.ts';
import { TemplateSync } from '../delivery/whatsapp/template-sync.ts';
import { SUBSCRIBED_WEBHOOK_FIELDS } from '../delivery/whatsapp/webhook-fields.ts';
import { WhatsAppSubscriptionClient } from '../delivery/whatsapp/webhook-subscription.client.ts';
import { WebhookSubscription } from '../delivery/whatsapp/webhook-subscription.ts';
import { WhatsAppCloud } from '../delivery/whatsapp/whatsapp-cloud.ts';
import { Clock, WhatsAppRoute } from '../delivery/whatsapp/whatsapp-route.ts';
import { ContactReadDrizzleRepository } from '../repositories/contact-read.drizzle-repository.ts';
import { MessagingSenderDrizzleRepository } from '../repositories/messaging-sender.drizzle-repository.ts';
import { MessagingTemplateDrizzleRepository } from '../repositories/messaging-template.drizzle-repository.ts';
import { NotificationWriteDrizzleRepository } from '../repositories/notification-write.drizzle-repository.ts';
import { RecipientReadDrizzleRepository } from '../repositories/recipient-read.drizzle-repository.ts';
import { DeliveryCanary } from '../services/delivery-canary.service.ts';
import { TemplateSyncStarter } from '../services/template-sync-starter.service.ts';
import { NotificationMetrics } from '../telemetry/notification-metrics.ts';
import { createCanaryActivities } from './canary.activities.ts';
import { CANARY_SCHEDULE_ID, syncCanarySchedule } from './canary.schedule.ts';
import { createNotificationActivities } from './notification.activities.ts';
import { notificationWorkflowsPath } from './notification.workflows-path.ts';
import { NOTIFICATION_TASK_QUEUE } from './notification-workflow.types.ts';
import { createTemplateSyncActivities } from './template-sync.activities.ts';

/**
 * Runs the flow and digest workflows (ROV-314, ROV-332) in notification-service when
 * NOTIFICATION_WORKER_ENABLED is 'true'. Without it in-app rows are still written, but no
 * email, push, SMS or WhatsApp message of a non-secret type leaves. It also keeps the delivery
 * canary's schedule (ROV-329) in line with NOTIFICATION_CANARY_CHANNELS.
 */
@Injectable()
export class NotificationWorkerService extends EmbeddedTemporalWorker {
  constructor(
    config: ConfigService,
    private readonly adapters: ChannelAdapters,
    private readonly consent: ConsentGate,
    private readonly metrics: NotificationMetrics,
    private readonly eventBus: EventBusService,
    private readonly canary: DeliveryCanary,
    private readonly rate: SenderRateLimiter,
    private readonly breaker: ProviderBreaker,
    private readonly templates: TemplateSendability,
    private readonly cloud: WhatsAppCloud,
    private readonly templateSyncStarter: TemplateSyncStarter,
    private readonly usage: SenderUsageAlerts,
    private readonly allowList: RecipientAllowList,
  ) {
    super(config, {
      flag: 'NOTIFICATION_WORKER_ENABLED',
      label: 'Notification worker',
      taskQueue: NOTIFICATION_TASK_QUEUE,
      loggerName: NotificationWorkerService.name,
      restartDelayMs: EMBEDDED_WORKER_RESTART_DELAY_MS,
    });
  }

  protected createActivities(db: DrizzleDB) {
    const recipients = new RecipientReadDrizzleRepository(db);
    const senders = new MessagingSenderDrizzleRepository(db);
    const writes = new NotificationWriteDrizzleRepository(db);
    const contacts = new ContactReadDrizzleRepository(db);
    const sender = new ChannelSender(
      this.adapters,
      this.consent,
      contacts,
      writes,
      new WhatsAppRoute(senders, recipients, new Clock(), this.templates),
      this.metrics,
      this.rate,
      this.breaker,
      this.usage,
      new SandboxGate(this.allowList, contacts),
    );
    return {
      ...createNotificationActivities({ sender, recipients, writes }),
      ...createCanaryActivities(this.eventBus, this.canary.settings?.userId ?? null),
      ...createTemplateSyncActivities(
        this.cloud.enabled
          ? new TemplateSync(
              senders,
              new MessagingTemplateDrizzleRepository(db),
              this.templates,
              this.cloud.templates,
              (sender) => this.cloud.open(sender),
              this.breaker,
              this.config.get<string>('INSTITUTE_PORTAL_URL'),
            )
          : null,
        this.cloud.enabled
          ? new WebhookSubscription(
              senders,
              (sender) => this.cloud.open(sender),
              new WhatsAppSubscriptionClient(
                this.config.getOrThrow<string>('WHATSAPP_API_BASE_URL'),
              ),
              {
                publicUrl: this.config.get<string>('WHATSAPP_WEBHOOK_PUBLIC_URL'),
                appId: this.config.get<string>('WHATSAPP_APP_ID'),
                appSecret: this.cloud.appSecret,
                verifyToken: this.cloud.verifyToken,
                fields: SUBSCRIBED_WEBHOOK_FIELDS,
              },
            )
          : null,
      ),
    };
  }

  protected workflowsPath(): string {
    return notificationWorkflowsPath();
  }

  /** The worker keeps running when the schedule cannot be brought up to date; the error is logged. */
  protected override async afterStart(address: string): Promise<void> {
    const connection = await Connection.connect({ address });
    try {
      await syncCanarySchedule(
        new Client({ connection }).schedule,
        this.canary.settings?.channels ?? null,
        this.logger,
      );
    } catch (err) {
      throw new Error(`Canary schedule ${CANARY_SCHEDULE_ID} could not be brought up to date`, {
        cause: err,
      });
    } finally {
      await connection.close();
    }
    // A failed start-up sync is retried at the next start; sends do not depend on it.
    await this.templateSyncStarter.startIfRegistryChanged().catch((err: unknown) => {
      this.logger.warn({ err }, 'WhatsApp template sync could not be started');
    });
  }
}
