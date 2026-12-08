import { Global, Module } from '@nestjs/common';
import { INSTITUTE_BILLING_ACCESS } from '@roviq/common-types';
import { InstituteModule } from './institute.module.ts';
import { InstituteService } from './institute.service.ts';

// Global so EE billing can suspend and lift through InstituteService without importing OSS.
@Global()
@Module({
  imports: [InstituteModule],
  providers: [{ provide: INSTITUTE_BILLING_ACCESS, useExisting: InstituteService }],
  exports: [INSTITUTE_BILLING_ACCESS],
})
export class InstituteBillingAccessModule {}
