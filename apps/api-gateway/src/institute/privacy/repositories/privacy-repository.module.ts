import { Module } from '@nestjs/common';
import { DataRetentionDrizzleRepository } from './data-retention.drizzle-repository.ts';
import { DataRetentionRepository } from './data-retention.repository.ts';
import { GrievanceDrizzleRepository } from './grievance.drizzle-repository.ts';
import { GrievanceRepository } from './grievance.repository.ts';
import { PrivacyContactDrizzleRepository } from './privacy-contact.drizzle-repository.ts';
import { PrivacyContactRepository } from './privacy-contact.repository.ts';

@Module({
  providers: [
    { provide: DataRetentionRepository, useClass: DataRetentionDrizzleRepository },
    { provide: GrievanceRepository, useClass: GrievanceDrizzleRepository },
    { provide: PrivacyContactRepository, useClass: PrivacyContactDrizzleRepository },
  ],
  exports: [DataRetentionRepository, GrievanceRepository, PrivacyContactRepository],
})
export class PrivacyRepositoryModule {}
