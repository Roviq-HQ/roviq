import type { NatsConnection } from '@nats-io/nats-core';
import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { AuditModule as AuditLibModule } from '@roviq/audit';
import type pg from 'pg';
import { AuditConsumer } from './audit.consumer.ts';
import { AuditInterceptor } from './audit.interceptor.ts';
import { AuditService } from './audit.service.ts';
import { AUDIT_DB_POOL, auditDbProvider } from './audit-db.provider.ts';
import { AuditPartitionMaintainer } from './audit-partition-maintainer.ts';
import { NATS_CONNECTION, natsProvider } from './nats.provider.ts';
import { AuditRepositoryModule } from './repositories/audit-repository.module.ts';
import { AuditPartitionWorkerService } from './workflows/partition.worker.ts';

@Module({
  imports: [AuditRepositoryModule, AuditLibModule],
  providers: [
    natsProvider,
    auditDbProvider,
    AuditPartitionMaintainer,
    AuditPartitionWorkerService,
    AuditConsumer,
    AuditService,
    AuditInterceptor,
  ],
  exports: [AuditInterceptor, AuditLibModule, AuditService],
})
export class AuditModule implements OnApplicationShutdown {
  constructor(
    @Inject(NATS_CONNECTION) private readonly nc: NatsConnection,
    @Inject(AUDIT_DB_POOL) private readonly pool: pg.Pool,
  ) {}

  // After AuditConsumer flushed and acked in onModuleDestroy.
  async onApplicationShutdown(): Promise<void> {
    await this.nc.close();
    await this.pool.end();
  }
}
