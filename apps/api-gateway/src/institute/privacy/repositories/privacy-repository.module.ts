import { Module } from '@nestjs/common';
import { DataRetentionDrizzleRepository } from './data-retention.drizzle-repository';
import { DataRetentionRepository } from './data-retention.repository';
import { GrievanceDrizzleRepository } from './grievance.drizzle-repository';
import { GrievanceRepository } from './grievance.repository';
import { PrivacyContactDrizzleRepository } from './privacy-contact.drizzle-repository';
import { PrivacyContactRepository } from './privacy-contact.repository';

@Module({
  providers: [
    { provide: DataRetentionRepository, useClass: DataRetentionDrizzleRepository },
    { provide: GrievanceRepository, useClass: GrievanceDrizzleRepository },
    { provide: PrivacyContactRepository, useClass: PrivacyContactDrizzleRepository },
  ],
  exports: [DataRetentionRepository, GrievanceRepository, PrivacyContactRepository],
})
export class PrivacyRepositoryModule {}
