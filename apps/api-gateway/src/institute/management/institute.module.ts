import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.ts';
import { FilesModule } from '../../files/files.module.ts';
import { InstituteResolver } from './institute.resolver.ts';
import { InstituteService } from './institute.service.ts';
import { InstituteSubscriptionResolver } from './institute.subscription.ts';
import { InstituteBrandingImageResolver } from './institute-branding-image.resolver.ts';
import { InstituteFieldResolver } from './institute-field.resolver.ts';
import { InstituteFirstAdminFieldResolver } from './institute-first-admin.resolver.ts';
import { InstituteRejectionLoaders } from './institute-rejection.loaders.ts';
import { InstituteRejectionFieldResolver } from './institute-rejection.resolver.ts';
import { InstituteRepositoryModule } from './repositories/institute-repository.module.ts';
import { InstituteSeederService } from './seed/institute-seeder.service.ts';
import { InstituteSetupService } from './seed/institute-setup.service.ts';
import { SeedRepositoryModule } from './seed/repositories/seed-repository.module.ts';

@Module({
  imports: [InstituteRepositoryModule, SeedRepositoryModule, FilesModule, AuthModule],
  providers: [
    InstituteService,
    InstituteResolver,
    InstituteFieldResolver, // scope-agnostic @ResolveField handlers (branding/config/identifiers/affiliations)
    InstituteFirstAdminFieldResolver, // platform and owning reseller only
    InstituteRejectionFieldResolver, // platform and the institute's reseller only
    InstituteRejectionLoaders,
    InstituteSubscriptionResolver,
    InstituteBrandingImageResolver,
    InstituteSeederService,
    InstituteSetupService,
  ],
  exports: [
    InstituteService,
    InstituteSeederService,
    InstituteSetupService,
    InstituteRepositoryModule,
  ],
})
export class InstituteModule {}
