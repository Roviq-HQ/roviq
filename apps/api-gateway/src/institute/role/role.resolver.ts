import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility } from '@roviq/casl';
import { UpdateRolePrimaryNavInput } from './dto/update-role-primary-nav.input.ts';
import { RoleModel } from './models/role.model.ts';
import type { RoleRecord } from './repositories/types.ts';
import { InstituteRoleService } from './role.service.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => RoleModel)
export class InstituteRoleResolver {
  constructor(private readonly service: InstituteRoleService) {}

  @Query(() => [RoleModel], {
    description: 'List institute roles available for primary-nav customization.',
  })
  @CheckAbility({ action: 'read', subject: 'Role' })
  async instituteRoles(): Promise<RoleRecord[]> {
    return this.service.list();
  }

  @Mutation(() => RoleModel, {
    description: "Set a role's phone bottom tab bar destinations.",
  })
  @CheckAbility({ action: 'update', subject: 'Role' })
  async updateRolePrimaryNav(@Args('input') input: UpdateRolePrimaryNavInput): Promise<RoleRecord> {
    return this.service.updatePrimaryNavSlugs(input.roleId, input.slugs);
  }
}
