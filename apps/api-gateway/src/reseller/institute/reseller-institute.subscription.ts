/**
 * Reseller-scope GraphQL subscriptions for institute events.
 *
 * Filtered by resellerId from JWT — reseller users only receive events for
 * institutes belonging to their reseller.
 *
 * The institute subscriptions return `InstituteModel`. Emitters spread the full
 * institute record into the payload so any selected field resolves. An
 * explicit `resolve` maps from the pubSub key (camelCase of the NATS
 * pattern — e.g. `instituteCreated`) to the subscription field payload.
 */
import { UseGuards } from '@nestjs/common';
import { Args, ID, Resolver, Subscription } from '@nestjs/graphql';
import {
  assertResellerContext,
  CurrentUser,
  GqlAuthGuard,
  ResellerScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import type { AuthUser, ResellerContext } from '@roviq/common-types';
import { SetupProgressModel } from '../../admin/institute/models/setup-progress.model.ts';
import { pubSub } from '../../common/pubsub.ts';
import { InstituteModel } from '../../institute/management/models/institute.model.ts';
import { ResellerInstituteService } from './reseller-institute.service.ts';

interface SubscriberContext {
  req: { user: ResellerContext };
}

// One list: stacked decorators run the lower one first.
@UseGuards(GqlAuthGuard, ResellerScopeGuard, AbilityGuard)
@Resolver()
export class ResellerInstituteSubscriptionResolver {
  constructor(private readonly institutes: ResellerInstituteService) {}

  /** New institute created under this reseller */
  @Subscription(() => InstituteModel, {
    resolve: (payload: { instituteCreated: InstituteModel }) => payload.instituteCreated,
    filter: (
      payload: { instituteCreated: { resellerId?: string | null } },
      _args: unknown,
      context: SubscriberContext,
    ) => payload.instituteCreated.resellerId === context.req.user.resellerId,
  })
  @CheckAbility({ action: 'read', subject: 'Institute' })
  resellerInstituteCreated() {
    return pubSub.asyncIterableIterator('INSTITUTE.created');
  }

  /** Status change on an institute under this reseller */
  @Subscription(() => InstituteModel, {
    resolve: (payload: { instituteStatusChanged: InstituteModel }) =>
      payload.instituteStatusChanged,
    filter: (
      payload: { instituteStatusChanged: { resellerId?: string | null } },
      _args: unknown,
      context: SubscriberContext,
    ) => payload.instituteStatusChanged.resellerId === context.req.user.resellerId,
  })
  @CheckAbility({ action: 'read', subject: 'Institute' })
  resellerInstituteStatusChanged() {
    return pubSub.asyncIterableIterator('INSTITUTE.status_changed');
  }

  @Subscription(() => SetupProgressModel, {
    description:
      "Setup progress of one of the reseller's institutes, one event per step. Another institute is not found.",
    resolve: (payload: { instituteSetupProgress: SetupProgressModel }) =>
      payload.instituteSetupProgress,
    // The event names the institute only, and an institute can move to another reseller while
    // somebody watches, so its reseller is read again for each event.
    filter: async function (
      this: ResellerInstituteSubscriptionResolver,
      payload: { instituteSetupProgress: { instituteId: string } },
      args: { instituteId: string },
      context: SubscriberContext,
    ) {
      const { instituteId } = payload.instituteSetupProgress;
      if (instituteId !== args.instituteId) return false;
      return this.institutes.isOwn(context.req.user.resellerId, instituteId);
    },
  })
  @CheckAbility({ action: 'read', subject: 'Institute' })
  async resellerInstituteSetupProgress(
    @CurrentUser() user: AuthUser,
    @Args('instituteId', { type: () => ID }) instituteId: string,
  ) {
    assertResellerContext(user);
    await this.institutes.assertOwn(user.resellerId, instituteId);
    return pubSub.asyncIterableIterator('INSTITUTE.setup_progress');
  }
}
