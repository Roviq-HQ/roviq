import { Module } from '@nestjs/common';
import { AuditModule } from '@roviq/audit';
import { TemporalClientModule } from '@roviq/temporal';
import { DataErasureResolver } from './data-erasure.resolver';
import { DataErasureService } from './data-erasure.service';
import { ErasurePolicyService } from './erasure-policy.service';
import { DataErasureRepositoryModule } from './repositories/data-erasure-repository.module';
import { DataErasureWorkerService } from './workflows/data-erasure.worker';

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
