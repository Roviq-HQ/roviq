import { Module } from '@nestjs/common';
import { DatabaseModule } from '@roviq/database';
import { AdminMonitoringModule } from '../admin-monitoring.module.ts';
import { AdminTenantAnalyticsResolver } from './admin-tenant-analytics.resolver.ts';
import { TenantAnalyticsDrizzleRepository } from './repositories/tenant-analytics.drizzle-repository.ts';
import { TenantAnalyticsRepository } from './repositories/tenant-analytics.repository.ts';
import { TenantAnalyticsService } from './tenant-analytics.service.ts';
import { TenantApiRequestsPlugin } from './tenant-api-requests.plugin.ts';

@Module({
  imports: [DatabaseModule, AdminMonitoringModule],
  providers: [
    { provide: TenantAnalyticsRepository, useClass: TenantAnalyticsDrizzleRepository },
    TenantAnalyticsService,
    AdminTenantAnalyticsResolver,
    TenantApiRequestsPlugin,
  ],
})
export class AdminTenantAnalyticsModule {}
