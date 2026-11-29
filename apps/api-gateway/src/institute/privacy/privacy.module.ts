import { Module } from '@nestjs/common';
import { GrievanceResolver } from './grievance.resolver';
import { GrievanceService } from './grievance.service';
import { PrivacyContactResolver } from './privacy-contact.resolver';
import { PrivacyContactService } from './privacy-contact.service';
import { PrivacyRepositoryModule } from './repositories/privacy-repository.module';

@Module({
  imports: [PrivacyRepositoryModule],
  providers: [GrievanceService, GrievanceResolver, PrivacyContactService, PrivacyContactResolver],
})
export class PrivacyModule {}
