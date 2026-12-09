import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { EntitlementService } from './entitlement.service.ts';
import { RequiresFeature } from './requires-feature.decorator.ts';

/** Place after the auth and scope guards and before `AbilityGuard`. */
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly entitlements: EntitlementService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const key = this.reflector.getAllAndOverride(RequiresFeature, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!key) return true;

    // The institute is the token's, never an argument's.
    const tenantId: unknown = GqlExecutionContext.create(context).getContext().req.user?.tenantId;
    if (typeof tenantId !== 'string' || !tenantId) {
      throw new BusinessException(ErrorCode.FORBIDDEN, 'Institute context required');
    }

    await this.entitlements.assertFeature(tenantId, key);
    return true;
  }
}
