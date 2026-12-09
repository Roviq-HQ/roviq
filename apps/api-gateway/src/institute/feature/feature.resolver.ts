import { UseGuards } from '@nestjs/common';
import { Args, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import type { AuthUser } from '@roviq/common-types';
import { EntitlementService } from '@roviq/entitlements';
import { FeatureOfferArgs } from './dto/feature-offer.args.ts';
import { FeatureOfferModel } from './models/feature-offer.model.ts';

// No ability: every member may know what the institute has, so screens can show a lock instead
// of a failing request.
@UseGuards(GqlAuthGuard, InstituteScopeGuard)
@Resolver()
export class FeatureResolver {
  constructor(private readonly entitlements: EntitlementService) {}

  @Query(() => [String], {
    description: "Paid feature keys the caller's institute has now.",
  })
  async myFeatures(@CurrentUser() user: AuthUser): Promise<string[]> {
    assertTenantContext(user);
    return [...(await this.entitlements.getFeatures(user.tenantId))];
  }

  @Query(() => FeatureOfferModel, {
    nullable: true,
    description:
      'What it costs to unlock a feature on its own. Null while the feature is sold only with a plan.',
  })
  featureOffer(@Args() _args: FeatureOfferArgs): FeatureOfferModel | null {
    return null;
  }
}
