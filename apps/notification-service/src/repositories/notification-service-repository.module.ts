import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { BillingReadDrizzleRepository } from './billing-read.drizzle-repository.ts';
import { BillingReadRepository } from './billing-read.repository.ts';
import { CanaryReadDrizzleRepository } from './canary-read.drizzle-repository.ts';
import { CanaryReadRepository } from './canary-read.repository.ts';
import { ConsentReadDrizzleRepository } from './consent-read.drizzle-repository.ts';
import { ConsentReadRepository } from './consent-read.repository.ts';
import { ContactReadDrizzleRepository } from './contact-read.drizzle-repository.ts';
import { ContactReadRepository } from './contact-read.repository.ts';
import { DeliveryReceiptDrizzleRepository } from './delivery-receipt.drizzle-repository.ts';
import { DeliveryReceiptRepository } from './delivery-receipt.repository.ts';
import { DeliveryStatsDrizzleRepository } from './delivery-stats.drizzle-repository.ts';
import { DeliveryStatsRepository } from './delivery-stats.repository.ts';
import { FlowArrivalDrizzleRepository } from './flow-arrival.drizzle-repository.ts';
import { FlowArrivalRepository } from './flow-arrival.repository.ts';
import { MessagingAccountDrizzleRepository } from './messaging-account.drizzle-repository.ts';
import { MessagingAccountRepository } from './messaging-account.repository.ts';
import { MessagingInboundDrizzleRepository } from './messaging-inbound.drizzle-repository.ts';
import { MessagingInboundRepository } from './messaging-inbound.repository.ts';
import { MessagingSenderDrizzleRepository } from './messaging-sender.drizzle-repository.ts';
import { MessagingSenderRepository } from './messaging-sender.repository.ts';
import { MessagingTemplateDrizzleRepository } from './messaging-template.drizzle-repository.ts';
import { MessagingTemplateRepository } from './messaging-template.repository.ts';
import { NotificationConfigReadDrizzleRepository } from './notification-config-read.drizzle-repository.ts';
import { NotificationConfigReadRepository } from './notification-config-read.repository.ts';
import { NotificationWriteDrizzleRepository } from './notification-write.drizzle-repository.ts';
import { NotificationWriteRepository } from './notification-write.repository.ts';
import { RecipientReadDrizzleRepository } from './recipient-read.drizzle-repository.ts';
import { RecipientReadRepository } from './recipient-read.repository.ts';
import { SenderUsageDrizzleRepository } from './sender-usage.drizzle-repository.ts';
import { SenderUsageRepository } from './sender-usage.repository.ts';

const REPOSITORIES = [
  { provide: NotificationConfigReadRepository, useClass: NotificationConfigReadDrizzleRepository },
  { provide: BillingReadRepository, useClass: BillingReadDrizzleRepository },
  { provide: RecipientReadRepository, useClass: RecipientReadDrizzleRepository },
  { provide: ContactReadRepository, useClass: ContactReadDrizzleRepository },
  { provide: CanaryReadRepository, useClass: CanaryReadDrizzleRepository },
  { provide: ConsentReadRepository, useClass: ConsentReadDrizzleRepository },
  { provide: DeliveryReceiptRepository, useClass: DeliveryReceiptDrizzleRepository },
  { provide: DeliveryStatsRepository, useClass: DeliveryStatsDrizzleRepository },
  { provide: FlowArrivalRepository, useClass: FlowArrivalDrizzleRepository },
  { provide: MessagingAccountRepository, useClass: MessagingAccountDrizzleRepository },
  { provide: MessagingInboundRepository, useClass: MessagingInboundDrizzleRepository },
  { provide: MessagingSenderRepository, useClass: MessagingSenderDrizzleRepository },
  { provide: MessagingTemplateRepository, useClass: MessagingTemplateDrizzleRepository },
  { provide: NotificationWriteRepository, useClass: NotificationWriteDrizzleRepository },
  { provide: SenderUsageRepository, useClass: SenderUsageDrizzleRepository },
];

@Module({
  imports: [DatabaseModule],
  providers: REPOSITORIES,
  exports: REPOSITORIES.map((r) => r.provide),
})
export class NotificationServiceRepositoryModule {}
