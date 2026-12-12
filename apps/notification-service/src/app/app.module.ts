import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TerminusModule } from '@nestjs/terminus';
import { EventBusModule } from '@roviq/event-bus';
import { REDIS_CLIENT, RedisModule } from '@roviq/redis';
import { TelemetryModule } from '@roviq/telemetry';
import { TemporalClientModule } from '@roviq/temporal';
import type { Redis } from 'ioredis';
import { type NotificationEnv, validate } from '../config/env.validation.ts';
import { Portals } from '../config/portals.ts';
import { RecipientAllowList } from '../config/sandbox-allow-list.ts';
import { BillingNotificationController } from '../controllers/billing-notification.controller.ts';
import { SmsWebhookController } from '../controllers/sms-webhook.controller.ts';
import { WhatsAppWebhookController } from '../controllers/whatsapp-webhook.controller.ts';
import { buildChannelAdapters, ChannelAdapters } from '../delivery/adapters/channel-adapters.ts';
import { ChannelSender } from '../delivery/channel-sender.ts';
import { ConsentGate, GuardianConsentGate } from '../delivery/consent-gate.ts';
import { ProviderBreaker } from '../delivery/rate/provider-breaker.ts';
import { SenderRateLimiter } from '../delivery/rate/sender-rate-limiter.ts';
import { SandboxGate } from '../delivery/sandbox-gate.ts';
import { SmsHttp } from '../delivery/sms/sms-http.ts';
import { SenderUsageAlerts } from '../delivery/whatsapp/sender-usage-alerts.ts';
import { TemplateSendability } from '../delivery/whatsapp/template-sendability.ts';
import { UnconfirmedDeliveryWatch } from '../delivery/whatsapp/unconfirmed-delivery-watch.ts';
import { WhatsAppCloud } from '../delivery/whatsapp/whatsapp-cloud.ts';
import { Clock, WhatsAppRoute } from '../delivery/whatsapp/whatsapp-route.ts';
import { HealthController } from '../health/health.controller.ts';
import { NotificationWorkerHealthIndicator } from '../health/worker.health.ts';
import { ApprovalListener } from '../listeners/approval.listener.ts';
import { ArrivalListener } from '../listeners/arrival.listener.ts';
import { AttendanceListener } from '../listeners/attendance.listener.ts';
import { AuthListener } from '../listeners/auth.listener.ts';
import { CanaryListener } from '../listeners/canary.listener.ts';
import { FeeListener } from '../listeners/fee.listener.ts';
import { LeaveListener } from '../listeners/leave.listener.ts';
import { MessagingSenderListener } from '../listeners/messaging-sender.listener.ts';
import { ResellerListener } from '../listeners/reseller.listener.ts';
import { SectionListener } from '../listeners/section.listener.ts';
import { TemplateSyncListener } from '../listeners/template-sync.listener.ts';
import { UserListener } from '../listeners/user.listener.ts';
import { NatsJetStreamModule } from '../nats/nats-jetstream.module.ts';
import { ContactReadRepository } from '../repositories/contact-read.repository.ts';
import { MessagingTemplateRepository } from '../repositories/messaging-template.repository.ts';
import { NotificationServiceRepositoryModule } from '../repositories/notification-service-repository.module.ts';
import { NotificationWriteRepository } from '../repositories/notification-write.repository.ts';
import { CanarySelfTest } from '../services/canary-self-test.service.ts';
import { DeliveryCanary } from '../services/delivery-canary.service.ts';
import { FlowArrivals } from '../services/flow-arrivals.service.ts';
import { MessagingAccountEvents } from '../services/messaging-account-events.service.ts';
import { NotificationDispatcher, RetryWait } from '../services/notification-dispatcher.service.ts';
import { RecipientResolver } from '../services/recipient-resolver.service.ts';
import { SmsWebhookService } from '../services/sms-webhook.service.ts';
import { TemplateSyncStarter } from '../services/template-sync-starter.service.ts';
import { WhatsAppWebhookService } from '../services/whatsapp-webhook.service.ts';
import { NotificationGauges } from '../telemetry/notification-gauges.ts';
import { NotificationMetrics } from '../telemetry/notification-metrics.ts';
import { NotificationStateGauges } from '../telemetry/notification-state-gauges.ts';
import { NotificationWorkerService } from '../workflows/notification.worker.ts';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate }),
    TelemetryModule,
    RedisModule,
    NotificationServiceRepositoryModule,
    NatsJetStreamModule,
    EventBusModule,
    TemporalClientModule,
    TerminusModule,
  ],
  controllers: [
    HealthController,
    BillingNotificationController,
    WhatsAppWebhookController,
    SmsWebhookController,
    ApprovalListener,
    ArrivalListener,
    AttendanceListener,
    AuthListener,
    CanaryListener,
    FeeListener,
    LeaveListener,
    MessagingSenderListener,
    ResellerListener,
    SectionListener,
    UserListener,
    TemplateSyncListener,
  ],
  providers: [
    {
      provide: ChannelAdapters,
      useFactory: (
        config: ConfigService<NotificationEnv, true>,
        contacts: ContactReadRepository,
        whatsapp: WhatsAppCloud,
        sms: SmsHttp,
      ) =>
        buildChannelAdapters(
          {
            NOTIFICATION_EMAIL_PROVIDER: config.get('NOTIFICATION_EMAIL_PROVIDER', { infer: true }),
            NOTIFICATION_PUSH_PROVIDER: config.get('NOTIFICATION_PUSH_PROVIDER', { infer: true }),
            NOTIFICATION_SMS_PROVIDER: config.get('NOTIFICATION_SMS_PROVIDER', { infer: true }),
            NOTIFICATION_WHATSAPP_PROVIDER: config.get('NOTIFICATION_WHATSAPP_PROVIDER', {
              infer: true,
            }),
            SMTP_URL: config.get('SMTP_URL', { infer: true }),
            EMAIL_FROM: config.get('EMAIL_FROM', { infer: true }),
            FCM_SERVICE_ACCOUNT_JSON: config.get('FCM_SERVICE_ACCOUNT_JSON', { infer: true }),
          },
          contacts,
          whatsapp,
          sms,
        ),
      inject: [ConfigService, ContactReadRepository, WhatsAppCloud, SmsHttp],
    },
    { provide: ConsentGate, useClass: GuardianConsentGate },
    {
      provide: SenderRateLimiter,
      useFactory: (redis: Redis) => new SenderRateLimiter(redis),
      inject: [REDIS_CLIENT],
    },
    {
      provide: ProviderBreaker,
      useFactory: (redis: Redis) => new ProviderBreaker(redis),
      inject: [REDIS_CLIENT],
    },
    {
      provide: RecipientAllowList,
      useFactory: (config: ConfigService<NotificationEnv, true>) =>
        RecipientAllowList.fromSettings(
          config.get('SANDBOX_ALLOWED_PHONES', { infer: true }),
          config.get('SANDBOX_ALLOWED_EMAILS', { infer: true }),
        ),
      inject: [ConfigService],
    },
    {
      provide: SandboxGate,
      useFactory: (allowList: RecipientAllowList, contacts: ContactReadRepository) =>
        new SandboxGate(allowList, contacts),
      inject: [RecipientAllowList, ContactReadRepository],
    },
    {
      provide: ChannelSender,
      useFactory: (
        adapters: ChannelAdapters,
        consent: ConsentGate,
        contacts: ContactReadRepository,
        writes: NotificationWriteRepository,
        whatsapp: WhatsAppRoute,
        metrics: NotificationMetrics,
        rate: SenderRateLimiter,
        breaker: ProviderBreaker,
        usage: SenderUsageAlerts,
        sandbox: SandboxGate,
      ) =>
        new ChannelSender(
          adapters,
          consent,
          contacts,
          writes,
          whatsapp,
          metrics,
          rate,
          breaker,
          usage,
          sandbox,
        ),
      inject: [
        ChannelAdapters,
        ConsentGate,
        ContactReadRepository,
        NotificationWriteRepository,
        WhatsAppRoute,
        NotificationMetrics,
        SenderRateLimiter,
        ProviderBreaker,
        SenderUsageAlerts,
        SandboxGate,
      ],
    },
    WhatsAppCloud,
    SmsHttp,
    {
      provide: TemplateSendability,
      useFactory: (templates: MessagingTemplateRepository) => new TemplateSendability(templates),
      inject: [MessagingTemplateRepository],
    },
    WhatsAppRoute,
    SenderUsageAlerts,
    Clock,
    NotificationDispatcher,
    FlowArrivals,
    RetryWait,
    Portals,
    RecipientResolver,
    WhatsAppWebhookService,
    MessagingAccountEvents,
    SmsWebhookService,
    NotificationWorkerService,
    NotificationWorkerHealthIndicator,
    NotificationMetrics,
    NotificationGauges,
    NotificationStateGauges,
    DeliveryCanary,
    CanarySelfTest,
    UnconfirmedDeliveryWatch,
    TemplateSyncStarter,
  ],
})
export class AppModule {}
