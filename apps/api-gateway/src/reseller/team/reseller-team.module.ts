import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { ResellerTeamDrizzleRepository } from './repositories/reseller-team.drizzle-repository.ts';
import { ResellerTeamRepository } from './repositories/reseller-team.repository.ts';
import { ResellerTeamResolver } from './reseller-team.resolver.ts';
import { ResellerTeamService } from './reseller-team.service.ts';

@Module({
  imports: [AuthModule],
  providers: [
    ResellerTeamService,
    ResellerTeamResolver,
    { provide: ResellerTeamRepository, useClass: ResellerTeamDrizzleRepository },
  ],
})
export class ResellerTeamModule {}
