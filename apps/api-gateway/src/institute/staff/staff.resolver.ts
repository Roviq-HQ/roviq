import { ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Args, Context, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AuditEntity, markAuditChanges } from '@roviq/audit';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import { AbilityGuard, CheckAbility, CurrentAbility } from '@roviq/casl';
import type { AppAbility, AuthUser } from '@roviq/common-types';
import type { StaffRole } from '../../auth/role-assignment.ts';
import { DeletedPersonModel } from '../../common/deleted-person.model.ts';
import { CreateStaffInput } from './dto/create-staff.input.ts';
import { ListStaffFilterInput } from './dto/list-staff-filter.input.ts';
import { UpdateStaffInput } from './dto/update-staff.input.ts';
import { StaffModel, StaffRoleModel, StaffStatistics } from './models/staff.model.ts';
import { StaffService } from './staff.service.ts';

const toRoleModel = (role: StaffRole): StaffRoleModel => ({
  id: role.id,
  name: role.displayName,
  isDefault: role.isDefault,
});

const auditRole = (role: StaffRole) => ({ id: role.id, name: role.displayName });

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => StaffModel)
export class StaffResolver {
  constructor(private readonly staffService: StaffService) {}

  @Query(() => [StaffModel], { description: 'List staff with optional filters' })
  @CheckAbility({ action: 'read', subject: 'Staff' })
  async listStaff(
    @Args('filter', { nullable: true }) filter?: ListStaffFilterInput,
  ): Promise<StaffModel[]> {
    return this.staffService.list(filter ?? {}) as Promise<StaffModel[]>;
  }

  @Query(() => StaffModel, { description: 'Get a single staff member by ID' })
  @CheckAbility({ action: 'read', subject: 'Staff' })
  async getStaffMember(@Args('id', { type: () => ID }) id: string): Promise<StaffModel> {
    return this.staffService.findById(id) as Promise<StaffModel>;
  }

  @Query(() => StaffStatistics, { description: 'Staff statistics aggregated by department' })
  @CheckAbility({ action: 'read', subject: 'Staff' })
  async staffStatistics(): Promise<StaffStatistics> {
    return this.staffService.statistics() as Promise<StaffStatistics>;
  }

  @Mutation(() => StaffModel, {
    description:
      'Create a new staff member with a role the caller may give (assignableStaffRoles); ROLE_NOT_ASSIGNABLE otherwise. Fails with EMPLOYEE_ID_DUPLICATE when a typed employee ID is already used by a current staff member.',
  })
  @CheckAbility({ action: 'create', subject: 'Staff' })
  async createStaffMember(
    @Args('input') input: CreateStaffInput,
    @CurrentUser() user: AuthUser,
  ): Promise<StaffModel> {
    assertTenantContext(user);
    return this.staffService.create(input, user) as Promise<StaffModel>;
  }

  @Query(() => [StaffRoleModel], {
    description:
      "The roles the caller may give a staff member: default staff roles that rank below the caller's own, and custom roles for a caller with full control. With `staffProfileId`, empty when the caller may not change that member's role.",
  })
  @CheckAbility({ action: 'read', subject: 'Staff' })
  async assignableStaffRoles(
    @CurrentUser() user: AuthUser,
    @CurrentAbility() ability: AppAbility,
    @Args(
      'staffProfileId',
      { type: () => ID, nullable: true },
      new ParseUUIDPipe({ optional: true }),
    )
    staffProfileId?: string,
  ): Promise<StaffRoleModel[]> {
    assertTenantContext(user);
    const roles = await this.staffService.assignableRoles(
      user,
      ability,
      staffProfileId ?? undefined,
    );
    return roles.map(toRoleModel);
  }

  @Mutation(() => StaffModel, {
    description:
      "Give a staff member another role. It applies when the member's session next refreshes. Fails with CANNOT_CHANGE_OWN_ROLE, MEMBER_ROLE_PROTECTED (their role does not rank below the caller's), ROLE_NOT_FOUND, ROLE_NOT_ASSIGNABLE or MEMBER_ALREADY_HAS_ROLE.",
  })
  @CheckAbility({ action: 'update', subject: 'Staff' })
  @AuditEntity({ entityType: 'Staff', idFrom: 'staffProfileId', actionType: 'UPDATE' })
  async changeStaffRole(
    @Args('staffProfileId', { type: () => ID }, ParseUUIDPipe) staffProfileId: string,
    @Args('roleId', { type: () => ID }, ParseUUIDPipe) roleId: string,
    @CurrentUser() user: AuthUser,
    @Context() ctx: { req: object },
  ): Promise<StaffModel> {
    assertTenantContext(user);
    const { staff, previous, current } = await this.staffService.changeRole(
      staffProfileId,
      roleId,
      user,
    );
    markAuditChanges(ctx.req, {
      role: { old: auditRole(previous), new: auditRole(current) },
    });
    return staff as StaffModel;
  }

  @Mutation(() => StaffModel, { description: 'Update staff member with optimistic concurrency' })
  @CheckAbility({ action: 'update', subject: 'Staff' })
  async updateStaffMember(
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateStaffInput,
  ): Promise<StaffModel> {
    return this.staffService.update(id, input) as Promise<StaffModel>;
  }

  @Mutation(() => Boolean, {
    description:
      'Send a staff member a new temporary password with their username, by email and SMS. Only before their first sign-in; at most once a minute and five times a day per person.',
  })
  @CheckAbility({ action: 'update', subject: 'Staff' })
  async resendStaffSignInDetails(
    @Args('staffProfileId', { type: () => ID }) staffProfileId: string,
  ): Promise<boolean> {
    return this.staffService.resendSignInDetails(staffProfileId);
  }

  @Query(() => [DeletedPersonModel], {
    description: 'Soft-deleted staff members of this institute, most recently deleted first.',
  })
  @CheckAbility({ action: 'restore', subject: 'Staff' })
  async listDeletedStaff(): Promise<DeletedPersonModel[]> {
    return this.staffService.listDeleted();
  }

  @Mutation(() => Boolean, {
    description:
      'Restore a soft-deleted staff member and clear the leaving date that delete set. Fails with EMPLOYEE_ID_DUPLICATE when a current staff member now has its employee ID.',
  })
  @CheckAbility({ action: 'restore', subject: 'Staff' })
  async restoreStaffMember(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    return this.staffService.restore(id);
  }

  @Mutation(() => Boolean, { description: 'Soft-delete staff member, sets date_of_leaving' })
  @CheckAbility({ action: 'delete', subject: 'Staff' })
  async deleteStaffMember(@Args('id', { type: () => ID }) id: string): Promise<boolean> {
    return this.staffService.delete(id);
  }
}
