import { Global, Module } from '@nestjs/common';
import { SUBSCRIPTION_READER } from '@roviq/common-types';
import { PaymentsModule } from '@roviq/ee-payments';
import { TemporalClientModule } from '@roviq/temporal';
import './billing.enums.ts';
import { AdminBillingResolver } from './admin/admin-billing.resolver.ts';
import { BillingRepository } from './billing.repository.ts';
import { BillingService } from './billing.service.ts';
import { BillingEventConsumer } from './billing-event.consumer.ts';
import {
  InstituteBillingSubscriptions,
  ResellerBillingSubscriptions,
} from './billing-subscriptions.resolver.ts';
import { EntitlementCacheConsumer } from './entitlement-cache.consumer.ts';
import { InstituteBillingResolver } from './institute/institute-billing.resolver.ts';
import { InvoiceFieldResolver } from './invoice-field.resolver.ts';
import { SubscriptionLapseDrizzleRepository } from './lapse/repositories/subscription-lapse.drizzle-repository.ts';
import { SubscriptionLapseRepository } from './lapse/repositories/subscription-lapse.repository.ts';
import { SubscriptionLapseService } from './lapse/subscription-lapse.service.ts';
import { PlanFieldResolver } from './plan-field.resolver.ts';
import { DashboardRepository } from './repositories/dashboard.repository.ts';
import { GatewayConfigRepository } from './repositories/gateway-config.repository.ts';
import { InvoiceRepository } from './repositories/invoice.repository.ts';
import { PaymentRepository } from './repositories/payment.repository.ts';
import { PlanRepository } from './repositories/plan.repository.ts';
import { SubscriptionRepository } from './repositories/subscription.repository.ts';
import { DashboardService } from './reseller/dashboard.service.ts';
import { GatewayConfigService } from './reseller/gateway-config.service.ts';
import { InvoiceService } from './reseller/invoice.service.ts';
import { InvoicePdfService } from './reseller/invoice-pdf.service.ts';
import { PaymentService } from './reseller/payment.service.ts';
import { PlanService } from './reseller/plan.service.ts';
import { ResellerBillingResolver } from './reseller/reseller-billing.resolver.ts';
import { SubscriptionService } from './reseller/subscription.service.ts';
import { ResellerDeletionConsumer } from './reseller-deletion.consumer.ts';
import { SubscriptionReaderImpl } from './subscription-reader.impl.ts';
import { CashfreeWebhookController } from './webhook/cashfree-webhook.controller.ts';
import { RazorpayWebhookController } from './webhook/razorpay-webhook.controller.ts';
import { BillingWorkerService } from './workflows/billing.worker.ts';

// Global so the OSS EntitlementService can inject SUBSCRIPTION_READER without importing EE.
@Global()
@Module({
  imports: [PaymentsModule, TemporalClientModule],
  controllers: [RazorpayWebhookController, CashfreeWebhookController, ResellerDeletionConsumer],
  providers: [
    BillingRepository,
    PlanRepository,
    SubscriptionRepository,
    InvoiceRepository,
    PaymentRepository,
    GatewayConfigRepository,
    DashboardRepository,
    BillingService,
    PlanService,
    SubscriptionService,
    InvoiceService,
    InvoicePdfService,
    PaymentService,
    GatewayConfigService,
    DashboardService,
    { provide: SubscriptionLapseRepository, useClass: SubscriptionLapseDrizzleRepository },
    SubscriptionLapseService,
    { provide: SUBSCRIPTION_READER, useClass: SubscriptionReaderImpl },
    EntitlementCacheConsumer,
    BillingEventConsumer,
    ResellerBillingResolver,
    AdminBillingResolver,
    InstituteBillingResolver,
    InvoiceFieldResolver,
    PlanFieldResolver,
    InstituteBillingSubscriptions,
    ResellerBillingSubscriptions,
    BillingWorkerService,
  ],
  exports: [SUBSCRIPTION_READER],
})
export class BillingModule {}
