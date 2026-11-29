import { Module } from '@nestjs/common';
import { GrievanceDrizzleRepository } from './grievance.drizzle-repository';
import { GrievanceRepository } from './grievance.repository';
import { PrivacyContactDrizzleRepository } from './privacy-contact.drizzle-repository';
import { PrivacyContactRepository } from './privacy-contact.repository';

@Module({
  providers: [
    { provide: GrievanceRepository, useClass: GrievanceDrizzleRepository },
    { provide: PrivacyContactRepository, useClass: PrivacyContactDrizzleRepository },
  ],
  exports: [GrievanceRepository, PrivacyContactRepository],
})
export class PrivacyRepositoryModule {}
