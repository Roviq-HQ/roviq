import { Module } from '@nestjs/common';
import { DataRetentionResolver } from './data-retention.resolver';
import { DataRetentionService } from './data-retention.service';
import { GrievanceResolver } from './grievance.resolver';
import { GrievanceService } from './grievance.service';
import { PrivacyContactResolver } from './privacy-contact.resolver';
import { PrivacyContactService } from './privacy-contact.service';
import { PrivacyRepositoryModule } from './repositories/privacy-repository.module';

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
