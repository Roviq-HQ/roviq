import { Module } from '@nestjs/common';
import { DataRetentionResolver } from './data-retention.resolver.ts';
import { DataRetentionService } from './data-retention.service.ts';
import { GrievanceResolver } from './grievance.resolver.ts';
import { GrievanceService } from './grievance.service.ts';
import { PrivacyContactResolver } from './privacy-contact.resolver.ts';
import { PrivacyContactService } from './privacy-contact.service.ts';
import { PrivacyRepositoryModule } from './repositories/privacy-repository.module.ts';

@Module({
  imports: [PrivacyRepositoryModule],
  providers: [
    DataRetentionService,
    DataRetentionResolver,
    GrievanceService,
    GrievanceResolver,
    PrivacyContactService,
    PrivacyContactResolver,
  ],
})
export class PrivacyModule {}
