import { Module } from '@nestjs/common';
import { EntitlementService } from './entitlement.service.ts';
import { FeatureGuard } from './feature.guard.ts';

@Module({
  // SUBSCRIPTION_READER comes from the global EE BillingModule when EE is on; a provider
  // for it here would hide that one.
  providers: [EntitlementService, FeatureGuard],
  exports: [EntitlementService, FeatureGuard],
})
export class EntitlementModule {}
