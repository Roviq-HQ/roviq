import { ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { Args, ID, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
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
import { type AuthUser, ErasureStudentState } from '@roviq/common-types';
import { DataErasureService, type ErasureRequestConnectionResult } from './data-erasure.service.ts';
import { DataErasureFilterInput } from './dto/data-erasure-filter.input.ts';
import { RejectDataErasureInput } from './dto/reject-data-erasure.input.ts';
import { RequestDataErasureInput } from './dto/request-data-erasure.input.ts';
import { SaveDataErasurePolicyInput } from './dto/save-data-erasure-policy.input.ts';
import { ErasurePolicyService } from './erasure-policy.service.ts';
import {
  DataErasureAvailabilityModel,
  DataErasureRequestConnection,
  DataErasureRequestModel,
  DataErasureRunModel,
  ErasurePolicyModel,
  ErasurePreviewModel,
} from './models/data-erasure.model.ts';

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver()
export class DataErasureResolver {
  constructor(
    private readonly service: DataErasureService,
    private readonly policy: ErasurePolicyService,
  ) {}

  // No ability: it names nobody, and every member may know whether a request can be acted on.
  @Query(() => DataErasureAvailabilityModel)
  dataErasureAvailability(@CurrentUser() user: AuthUser): Promise<DataErasureAvailabilityModel> {
    assertTenantContext(user);
    return this.service.availability(user);
  }

  @Query(() => ErasurePolicyModel, {
    nullable: true,
    description: 'What an erasure request erases in the institute; null until it is set up',
  })
  @CheckAbility({ action: 'read', subject: 'DataErasureRequest', rows: 'scoped' })
  dataErasurePolicy(
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<ErasurePolicyModel | null> {
    return this.policy.get(access);
  }

  @Mutation(() => ErasurePolicyModel, {
    description:
      'Choose what an erasure request erases. A request approved before keeps what was fixed at its approval. Not available in an impersonation session.',
  })
  @CheckAbility({ action: 'update_config', subject: 'Institute' })
  saveDataErasurePolicy(
    @Args('input') input: SaveDataErasurePolicyInput,
    @CurrentUser() user: AuthUser,
  ): Promise<ErasurePolicyModel> {
    assertTenantContext(user);
    return this.policy.save(user, input);
  }

  @Query(() => ErasurePreviewModel, {
    description:
      'What an erasure would erase for a student now. Counts are for who may approve a pending request they have no part in; a guardian sees a linked child.',
  })
  @CheckAbility({ action: 'read', subject: 'DataErasureRequest', rows: 'scoped' })
  dataErasurePreview(
    @Args('studentProfileId', { type: () => ID }, ParseUUIDPipe) studentProfileId: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<ErasurePreviewModel> {
    return this.service.preview(access, studentProfileId);
  }

  @Query(() => DataErasureRequestConnection, {
    description:
      'Erasure requests, newest first; a guardian sees those of linked children. `first` is capped at 100.',
  })
  @CheckAbility({ action: 'read', subject: 'DataErasureRequest', rows: 'scoped' })
  dataErasureRequests(
    @CurrentReadAccess() access: InstituteReadAccess,
    // Optional, not `| null`: a union emits no class metadata, and the input would go unvalidated.
    @Args('filter', { type: () => DataErasureFilterInput, nullable: true })
    filter?: DataErasureFilterInput,
    @Args('first', { type: () => Int, nullable: true, defaultValue: 25 }) first?: number,
    @Args('after', { type: () => String, nullable: true }) after?: string,
  ): Promise<ErasureRequestConnectionResult> {
    return this.service.list(access, filter ?? {}, first ?? null, after ?? null);
  }

  @Query(() => DataErasureRequestModel)
  @CheckAbility({ action: 'read', subject: 'DataErasureRequest', rows: 'scoped' })
  dataErasureRequest(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<DataErasureRequestModel> {
    return this.service.get(access, id);
  }

  @Mutation(() => DataErasureRequestModel, {
    description:
      'Ask to erase a student’s data. A guardian asks for a linked child; staff record a written request. A student has one open request. Not available in an impersonation session.',
  })
  @CheckAbility({ action: 'create', subject: 'DataErasureRequest', rows: 'scoped' })
  requestDataErasure(
    @Args('input') input: RequestDataErasureInput,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<DataErasureRequestModel> {
    return this.service.request(access, input);
  }

  @Mutation(() => DataErasureRequestModel, {
    description:
      'PENDING → WITHDRAWN. Whoever asked takes it back, and nobody else. Not available in an impersonation session.',
  })
  @CheckAbility({ action: 'withdraw', subject: 'DataErasureRequest', rows: 'scoped' })
  withdrawDataErasureRequest(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<DataErasureRequestModel> {
    return this.service.withdraw(access, id);
  }

  @Mutation(() => DataErasureRunModel, {
    description:
      'PENDING → APPROVED, and the erasure starts. What is erased is fixed now and cannot be undone. `expectedPolicyVersion` and `expectedStudentState` are those of the preview: CONCURRENT_MODIFICATION when either changed. ERASURE_OWN_REQUEST for whoever asked, for the student and for who is or was a guardian of the student. ERASURE_NOT_AVAILABLE while erasing is off on the server. Not available in an impersonation session.',
  })
  @CheckAbility({ action: 'approve', subject: 'DataErasureRequest' })
  approveDataErasureRequest(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @Args('expectedPolicyVersion', { type: () => Int }) expectedPolicyVersion: number,
    @Args('expectedStudentState', { type: () => ErasureStudentState })
    expectedStudentState: ErasureStudentState,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<DataErasureRunModel> {
    return this.service.approve(access, id, {
      policyVersion: expectedPolicyVersion,
      studentState: expectedStudentState,
    });
  }

  @Mutation(() => DataErasureRequestModel, {
    description:
      'PENDING → REJECTED, with a reason the family can read. Not available in an impersonation session.',
  })
  @CheckAbility({ action: 'reject', subject: 'DataErasureRequest' })
  rejectDataErasureRequest(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @Args('input') input: RejectDataErasureInput,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<DataErasureRequestModel> {
    return this.service.reject(access, id, input.erasureRejectionText);
  }

  @Mutation(() => DataErasureRunModel, {
    description:
      'Run a FAILED request again, an APPROVED one whose run did not start, or an IN_PROGRESS one whose run ended without a result; a run that is going is left alone. It erases what was fixed at approval. Not available in an impersonation session.',
  })
  @CheckAbility({ action: 'approve', subject: 'DataErasureRequest' })
  retryDataErasureRequest(
    @Args('id', { type: () => ID }, ParseUUIDPipe) id: string,
    @CurrentReadAccess() access: InstituteReadAccess,
  ): Promise<DataErasureRunModel> {
    return this.service.retry(access, id);
  }
}
