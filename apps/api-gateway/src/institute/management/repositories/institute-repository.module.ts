import { Module } from '@nestjs/common';
import { InstituteDrizzleRepository } from './institute.drizzle-repository.ts';
import { InstituteRepository } from './institute.repository.ts';
import { InstituteDetailsDrizzleRepository } from './institute-details.drizzle-repository.ts';
import { InstituteDetailsRepository } from './institute-details.repository.ts';
import { OwnInstituteDrizzleRepository } from './own-institute.drizzle-repository.ts';
import { OwnInstituteRepository } from './own-institute.repository.ts';

@Module({
  providers: [
    { provide: InstituteRepository, useClass: InstituteDrizzleRepository },
    { provide: OwnInstituteRepository, useClass: OwnInstituteDrizzleRepository },
    { provide: InstituteDetailsRepository, useClass: InstituteDetailsDrizzleRepository },
  ],
  exports: [InstituteRepository, OwnInstituteRepository, InstituteDetailsRepository],
})
export class InstituteRepositoryModule {}
