import { ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  assertTenantContext,
  CurrentUser,
  GqlAuthGuard,
  InstituteScopeGuard,
} from '@roviq/auth-backend';
import {
  AbilityGuard,
  CheckAbility,
  CurrentReadAccess,
  type InstituteReadAccess,
} from '@roviq/casl';
import { type AuthUser, TcClearanceDepartment } from '@roviq/common-types';
import { CertificateService } from './certificate.service.ts';
import {
  ListTCFilterInput,
  RequestDuplicateTCInput,
  RequestTCInput,
} from './dto/request-tc.input.ts';
import { OverrideTcClearanceInput, RecordTcClearanceInput } from './dto/tc-clearance.input.ts';
import { TCModel, TcClearanceDecisionModel, TcClearanceRequestModel } from './models/tc.model.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => TCModel)
export class TCResolver {
  constructor(private readonly certService: CertificateService) {}

  @Mutation(() => TCModel, {
    description: 'Request a Transfer Certificate — starts TCIssuanceWorkflow',
  })
  @CheckAbility({ action: 'create', subject: 'TC' })
  async requestTC(
    @Args('input') input: RequestTCInput,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.requestTC(user, input);
  }

  @Mutation(() => TCModel, { description: 'Approve a TC (principal only)' })
  @CheckAbility({ action: 'manage', subject: 'TC' })
  async approveTC(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.approveTC(user, id);
  }

  @Mutation(() => TCModel, { description: 'Reject a transfer certificate request' })
  @CheckAbility({ action: 'manage', subject: 'TC' })
  async rejectTC(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @Args('reason') reason: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.rejectTC(user, id, reason);
  }

  @Mutation(() => TCModel, {
    description: 'Render the PDF of an issued TC that has none (the render at issue failed)',
  })
  @CheckAbility({ action: 'manage', subject: 'TC' })
  async generateTCPdf(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.generateTCPdf(user, id);
  }

  @Mutation(() => TCModel, {
    description: 'Issue TC — generates serial, PDF, marks student transferred_out',
  })
  @CheckAbility({ action: 'manage', subject: 'TC' })
  async issueTC(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.issueTC(user, id);
  }

  @Query(() => TCModel, { description: 'Get TC details including 20-field CBSE data snapshot' })
  @CheckAbility({ action: 'read', subject: 'TC' })
  async getTCDetails(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.getTCDetails(user, id);
  }

  @Query(() => [TCModel], { description: 'List TCs with optional filters' })
  @CheckAbility({ action: 'read', subject: 'TC' })
  async listTCs(
    @CurrentUser() user: AuthUser,
    @Args('filter', { nullable: true }) filter?: ListTCFilterInput,
  ): Promise<TCModel[]> {
    assertTenantContext(user);
    return this.certService.listTCs(user, filter);
  }

  @Mutation(() => TCModel, {
    description: 'Request duplicate TC (PRD §5.3) — is_duplicate=true, references original',
  })
  @CheckAbility({ action: 'create', subject: 'TC' })
  async requestDuplicateTC(
    @Args('input') input: RequestDuplicateTCInput,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.requestDuplicateTC(user, {
      originalTcId: input.originalTcId,
      reason: input.reason,
      duplicateFee: input.duplicateFee ? BigInt(input.duplicateFee) : undefined,
    });
  }

  @Mutation(() => TcClearanceDecisionModel, {
    description:
      "A department clears the student or puts the request on hold (a note says what is pending). Only while the TC is CLEARANCE_PENDING, for a department the request asks and the caller's rule covers, and not on an entry the principal cleared; the last clear starts the TC data.",
  })
  @CheckAbility({ action: 'update', subject: 'TcClearance', rows: 'scoped' })
  async recordTcClearance(
    @Args('input') input: RecordTcClearanceInput,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<TcClearanceDecisionModel> {
    return this.certService.recordTcClearance(access.user, access.ability, input);
  }

  @Mutation(() => TCModel, {
    description:
      "The principal clears a department's entry in its place with a written reason; refused for an entry already cleared",
  })
  @CheckAbility({ action: 'manage', subject: 'TC' })
  async overrideTcClearance(
    @Args('input') input: OverrideTcClearanceInput,
    @CurrentUser() user: AuthUser,
  ): Promise<TCModel> {
    assertTenantContext(user);
    return this.certService.overrideTcClearance(user, input);
  }

  @Query(() => [TcClearanceRequestModel], {
    description:
      'The clearance desk: requests in CLEARANCE_PENDING that ask a department the caller decides for, oldest first',
  })
  @CheckAbility({ action: 'update', subject: 'TcClearance', rows: 'scoped' })
  async tcClearanceRequests(
    @CurrentReadAccess() access: InstituteReadAccess,
    @Args('department', { type: () => TcClearanceDepartment, nullable: true })
    department?: TcClearanceDepartment,
  ): Promise<TcClearanceRequestModel[]> {
    return this.certService.tcClearanceRequests(access.user, access.ability, department);
  }
}
