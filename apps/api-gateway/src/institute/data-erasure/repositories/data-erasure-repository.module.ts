import { Module } from '@nestjs/common';
import { ErasurePolicyDrizzleRepository } from './erasure-policy.drizzle-repository.ts';
import { ErasurePolicyRepository } from './erasure-policy.repository.ts';
import { ErasureRequestDrizzleRepository } from './erasure-request.drizzle-repository.ts';
import { ErasureRequestRepository } from './erasure-request.repository.ts';

@Module({
  providers: [
    { provide: ErasurePolicyRepository, useClass: ErasurePolicyDrizzleRepository },
    { provide: ErasureRequestRepository, useClass: ErasureRequestDrizzleRepository },
  ],
  exports: [ErasurePolicyRepository, ErasureRequestRepository],
})
export class DataErasureRepositoryModule {}
