import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.ts';
import { AuthModule } from '../auth/auth.module.ts';
import { DlqModule } from '../dlq/dlq.module.ts';
import { FilesModule } from '../files/files.module.ts';
import { InstituteGroupModule } from '../institute/institute-group/institute-group.module.ts';
import { InstituteModule } from '../institute/management/institute.module.ts';
import { InstituteSetupModule } from '../institute/setup/institute-setup.module.ts';
import { AdminAttendanceModule } from './attendance/admin-attendance.module.ts';
import { AdminAuditResolver } from './audit/admin-audit.resolver.ts';
import { AdminComplianceExportModule } from './compliance-export/admin-compliance-export.module.ts';
import { AdminDlqResolver } from './dlq/admin-dlq.resolver.ts';
import { DlqInstituteNameLoader } from './dlq/dlq-institute-name.loader.ts';
import { AdminImpersonationResolver } from './impersonation/admin-impersonation.resolver.ts';
import { AdminImpersonationSubscriptionResolver } from './impersonation/admin-impersonation.subscription.ts';
import { AdminInstituteLoaders } from './institute/admin-institute.loaders.ts';
import { AdminInstituteResolver } from './institute/admin-institute.resolver.ts';
import { AdminInstituteService } from './institute/admin-institute.service.ts';
import { AdminInstituteSubscriptionResolver } from './institute/admin-institute.subscription.ts';
import { AdminInstituteFieldResolver } from './institute/admin-institute-field.resolver.ts';
import { AdminInstituteRepositoryModule } from './institute/repositories/admin-institute-repository.module.ts';
import { AdminInstituteGroupResolver } from './institute-group/admin-institute-group.resolver.ts';
import { AdminMessagingModule } from './messaging/admin-messaging.module.ts';
import { AdminMonitoringModule } from './monitoring/admin-monitoring.module.ts';
import { AdminNotificationHealthModule } from './monitoring/notification-health/admin-notification-health.module.ts';
import { AdminTenantAnalyticsModule } from './monitoring/tenant-analytics/admin-tenant-analytics.module.ts';
import { AdminNotificationModule } from './notification/admin-notification.module.ts';
import { AdminResellerResolver } from './reseller/admin-reseller.resolver.ts';
import { AdminResellerService } from './reseller/admin-reseller.service.ts';
import { AdminResellerSubscriptionResolver } from './reseller/admin-reseller.subscription.ts';
import { AdminResellerRepositoryModule } from './reseller/repositories/admin-reseller-repository.module.ts';
import { AdminUserModule } from './user/admin-user.module.ts';

@Module({
  imports: [
    FilesModule,
    AuthModule, // provides AuthEventService
    AuditModule, // provides AuditService
    DlqModule, // provides DlqService
    InstituteGroupModule, // provides InstituteGroupService for admin group operations
    InstituteModule, // provides InstituteService for admin institute operations
    InstituteSetupModule, // runs the setup workflow that approval starts (ROV-232)
    AdminUserModule,
    AdminInstituteRepositoryModule,
    AdminResellerRepositoryModule,
    AdminAttendanceModule, // cross-tenant attendance summary (ROV admin attendance view)
    AdminMonitoringModule, // system health + tenant analytics (ROV-184)
    AdminTenantAnalyticsModule,
    AdminNotificationHealthModule,
    AdminComplianceExportModule, // compliance exports of any institute (ROV-296)
    AdminNotificationModule, // notification delivery log for support (ROV-314)
    AdminMessagingModule, // WhatsApp senders and usage (ROV-319)
  ],
  providers: [
    AdminResellerService,
    AdminResellerResolver,
    AdminResellerSubscriptionResolver,
    AdminInstituteGroupResolver,
    AdminInstituteService,
    AdminInstituteResolver,
    AdminInstituteFieldResolver, // admin-only resellerName/groupName on InstituteModel
    AdminInstituteLoaders, // request-scoped DataLoaders for the field resolver
    AdminInstituteSubscriptionResolver,
    AdminImpersonationResolver,
    AdminImpersonationSubscriptionResolver,
    AdminAuditResolver,
    AdminDlqResolver,
    DlqInstituteNameLoader,
  ],
})
export class AdminModule {}
