import { Module } from '@nestjs/common';
import { EntitlementModule } from '@roviq/entitlements';
import { FeatureResolver } from './feature.resolver.ts';

@Module({
  imports: [EntitlementModule],
  providers: [FeatureResolver],
})
export class FeatureModule {}
