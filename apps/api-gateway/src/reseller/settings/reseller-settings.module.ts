import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { FilesModule } from '../../files/files.module.ts';
import { ResellerFileResolver } from '../file/reseller-file.resolver.ts';
import { ResellerSettingsDrizzleRepository } from './repositories/reseller-settings.drizzle-repository.ts';
import { ResellerSettingsRepository } from './repositories/reseller-settings.repository.ts';
import { ResellerSettingsResolver } from './reseller-settings.resolver.ts';
import { ResellerSettingsService } from './reseller-settings.service.ts';

@Module({
  imports: [AuthModule, FilesModule],
  providers: [
    ResellerSettingsService,
    ResellerSettingsResolver,
    ResellerFileResolver,
    { provide: ResellerSettingsRepository, useClass: ResellerSettingsDrizzleRepository },
  ],
})
export class ResellerSettingsModule {}
