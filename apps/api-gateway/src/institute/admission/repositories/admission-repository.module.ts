import { Module } from '@nestjs/common';
import { AdmissionDrizzleRepository } from './admission.drizzle-repository.ts';
import { AdmissionRepository } from './admission.repository.ts';

@Module({
  providers: [{ provide: AdmissionRepository, useClass: AdmissionDrizzleRepository }],
  exports: [AdmissionRepository],
})
export class AdmissionRepositoryModule {}
