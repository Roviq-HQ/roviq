import { Module } from '@nestjs/common';
import { InstituteSeederDrizzleRepository } from './institute-seeder.drizzle-repository.ts';
import { InstituteSeederRepository } from './institute-seeder.repository.ts';
import { InstituteSetupDrizzleRepository } from './institute-setup.drizzle-repository.ts';
import { InstituteSetupRepository } from './institute-setup.repository.ts';

@Module({
  providers: [
    { provide: InstituteSeederRepository, useClass: InstituteSeederDrizzleRepository },
    { provide: InstituteSetupRepository, useClass: InstituteSetupDrizzleRepository },
  ],
  exports: [InstituteSeederRepository, InstituteSetupRepository],
})
export class SeedRepositoryModule {}
