import { Module } from '@nestjs/common';
import { ErasurePolicyDrizzleRepository } from './erasure-policy.drizzle-repository';
import { ErasurePolicyRepository } from './erasure-policy.repository';
import { ErasureRequestDrizzleRepository } from './erasure-request.drizzle-repository';
import { ErasureRequestRepository } from './erasure-request.repository';

@Module({
  providers: [
    { provide: ErasurePolicyRepository, useClass: ErasurePolicyDrizzleRepository },
    { provide: ErasureRequestRepository, useClass: ErasureRequestDrizzleRepository },
  ],
  exports: [ErasurePolicyRepository, ErasureRequestRepository],
})
export class DataErasureRepositoryModule {}
