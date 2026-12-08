import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.ts';
import { AuthModule } from '../auth/auth.module.ts';
import { InstituteGroupModule } from '../institute/institute-group/institute-group.module.ts';
import { InstituteModule } from '../institute/management/institute.module.ts';
import { ResellerAuditResolver } from './audit/reseller-audit.resolver.ts';
import { ResellerImpersonationResolver } from './impersonation/reseller-impersonation.resolver.ts';
import { ResellerAcademicDrizzleRepository } from './institute/repositories/reseller-academic.drizzle-repository.ts';
import { ResellerAcademicRepository } from './institute/repositories/reseller-academic.repository.ts';
import { ResellerInstituteLoaders } from './institute/reseller-institute.loaders.ts';
import { ResellerInstituteResolver } from './institute/reseller-institute.resolver.ts';
import { ResellerInstituteService } from './institute/reseller-institute.service.ts';
import { ResellerInstituteSubscriptionResolver } from './institute/reseller-institute.subscription.ts';
import { ResellerInstituteFieldResolver } from './institute/reseller-institute-field.resolver.ts';
import { ResellerInstituteGroupResolver } from './institute-group/reseller-institute-group.resolver.ts';
import { ResellerInstituteGroupService } from './institute-group/reseller-institute-group.service.ts';
import { ResellerSettingsModule } from './settings/reseller-settings.module.ts';
import { ResellerTeamModule } from './team/reseller-team.module.ts';
import { ResellerUserModule } from './user/reseller-user.module.ts';

@Module({
  imports: [
    AuthModule,
    AuditModule,
    InstituteModule,
    InstituteGroupModule,
    ResellerUserModule,
    ResellerTeamModule,
    ResellerSettingsModule,
  ],
  providers: [
    ResellerInstituteSubscriptionResolver,
    ResellerInstituteResolver,
    ResellerInstituteFieldResolver,
    ResellerInstituteLoaders,
    ResellerInstituteService,
    { provide: ResellerAcademicRepository, useClass: ResellerAcademicDrizzleRepository },
    ResellerInstituteGroupResolver,
    ResellerInstituteGroupService,
    ResellerImpersonationResolver,
    ResellerAuditResolver,
  ],
})
export class ResellerModule {}
