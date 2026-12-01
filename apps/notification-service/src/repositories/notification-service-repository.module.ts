import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { BillingReadDrizzleRepository } from './billing-read.drizzle-repository';
import { BillingReadRepository } from './billing-read.repository';
import { CanaryReadDrizzleRepository } from './canary-read.drizzle-repository';
import { CanaryReadRepository } from './canary-read.repository';
import { ConsentReadDrizzleRepository } from './consent-read.drizzle-repository';
import { ConsentReadRepository } from './consent-read.repository';
import { ContactReadDrizzleRepository } from './contact-read.drizzle-repository';
import { ContactReadRepository } from './contact-read.repository';
import { DeliveryReceiptDrizzleRepository } from './delivery-receipt.drizzle-repository';
import { DeliveryReceiptRepository } from './delivery-receipt.repository';
import { DeliveryStatsDrizzleRepository } from './delivery-stats.drizzle-repository';
import { DeliveryStatsRepository } from './delivery-stats.repository';
import { FlowArrivalDrizzleRepository } from './flow-arrival.drizzle-repository';
import { FlowArrivalRepository } from './flow-arrival.repository';
import { MessagingAccountDrizzleRepository } from './messaging-account.drizzle-repository';
import { MessagingAccountRepository } from './messaging-account.repository';
import { MessagingInboundDrizzleRepository } from './messaging-inbound.drizzle-repository';
import { MessagingInboundRepository } from './messaging-inbound.repository';
import { MessagingSenderDrizzleRepository } from './messaging-sender.drizzle-repository';
import { MessagingSenderRepository } from './messaging-sender.repository';
import { MessagingTemplateDrizzleRepository } from './messaging-template.drizzle-repository';
import { MessagingTemplateRepository } from './messaging-template.repository';
import { NotificationConfigReadDrizzleRepository } from './notification-config-read.drizzle-repository';
import { NotificationConfigReadRepository } from './notification-config-read.repository';
import { NotificationWriteDrizzleRepository } from './notification-write.drizzle-repository';
import { NotificationWriteRepository } from './notification-write.repository';
import { RecipientReadDrizzleRepository } from './recipient-read.drizzle-repository';
import { RecipientReadRepository } from './recipient-read.repository';
import { SenderUsageDrizzleRepository } from './sender-usage.drizzle-repository';
import { SenderUsageRepository } from './sender-usage.repository';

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
