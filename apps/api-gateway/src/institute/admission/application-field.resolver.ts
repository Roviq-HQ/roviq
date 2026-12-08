import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { assertTenantContext, CurrentUser } from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';
import { I18nTextScalar } from '@roviq/nestjs-graphql';
import { instituteDayOf } from '../../common/timezone/index.ts';
import { InstituteTimezoneLoader } from './institute-timezone.loader.ts';
import { ApplicationModel } from './models/application.model.ts';
import { StandardNameLoaders } from './standard-name.loaders.ts';

// Field-only: the parent was already read through ApplicationResolver's guards.
@Resolver(() => ApplicationModel)
export class ApplicationFieldResolver {
  constructor(
    private readonly standards: StandardNameLoaders,
    private readonly instituteTimezone: InstituteTimezoneLoader,
  ) {}

  @ResolveField(() => I18nTextScalar, {
    nullable: true,
    description: 'Name (i18n) of the standard applied for',
  })
  standardName(
    @Parent() application: ApplicationModel,
    @CurrentUser() user: AuthUser,
  ): Promise<I18nContent | null> {
    assertTenantContext(user);
    return this.standards.byId(user).load(application.standardId);
  }

  @ResolveField(() => String, {
    nullable: true,
    description:
      'Last day the offer can be accepted: the day of offerExpiresAt in the institute timezone (YYYY-MM-DD). Null without a deadline.',
  })
  async offerAcceptBy(
    @Parent() application: ApplicationModel,
    @CurrentUser() user: AuthUser,
  ): Promise<string | null> {
    assertTenantContext(user);
    if (!application.offerExpiresAt) return null;
    return instituteDayOf(application.offerExpiresAt, await this.instituteTimezone.load());
  }
}
