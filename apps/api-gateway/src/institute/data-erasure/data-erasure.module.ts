import { Module } from '@nestjs/common';
import { AuditModule } from '@roviq/audit';
import { TemporalClientModule } from '@roviq/temporal';
import { DataErasureResolver } from './data-erasure.resolver.ts';
import { DataErasureService } from './data-erasure.service.ts';
import { ErasurePolicyService } from './erasure-policy.service.ts';
import { DataErasureRepositoryModule } from './repositories/data-erasure-repository.module.ts';
import { DataErasureWorkerService } from './workflows/data-erasure.worker.ts';

@Module({
  imports: [AuditModule, DataErasureRepositoryModule, TemporalClientModule],
  providers: [
    DataErasureResolver,
    DataErasureService,
    DataErasureWorkerService,
    ErasurePolicyService,
  ],
})
export class DataErasureModule {}
