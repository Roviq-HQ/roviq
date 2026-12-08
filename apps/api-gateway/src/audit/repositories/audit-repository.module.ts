import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { AuditPartitionDrizzleRepository } from './audit-partition.drizzle-repository.ts';
import { AuditPartitionRepository } from './audit-partition.repository.ts';
import { AuditQueryDrizzleRepository } from './audit-query.drizzle-repository.ts';
import { AuditQueryRepository } from './audit-query.repository.ts';
import { AuditWriteDrizzleRepository } from './audit-write.drizzle-repository.ts';
import { AuditWriteRepository } from './audit-write.repository.ts';

@Module({
  imports: [DatabaseModule],
  providers: [
    { provide: AuditQueryRepository, useClass: AuditQueryDrizzleRepository },
    { provide: AuditWriteRepository, useClass: AuditWriteDrizzleRepository },
    { provide: AuditPartitionRepository, useClass: AuditPartitionDrizzleRepository },
  ],
  exports: [AuditQueryRepository, AuditWriteRepository, AuditPartitionRepository],
})
export class AuditRepositoryModule {}
