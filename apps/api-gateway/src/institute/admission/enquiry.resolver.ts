import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver, Subscription } from '@nestjs/graphql';
import { GqlAuthGuard, InstituteScopeGuard } from '@roviq/auth-backend';
import {
  AbilityGuard,
  type AbilityRequestContext,
  CheckAbility,
  CurrentReadAccess,
  type InstituteReadAccess,
} from '@roviq/casl';
import { pubSub } from '../../common/pubsub.ts';
import { AdmissionService } from './admission.service.ts';
import { AdmissionQueryService } from './admission-query.service.ts';
import { CreateEnquiryInput } from './dto/create-enquiry.input.ts';
import { EnquiryFilterInput } from './dto/enquiry-filter.input.ts';
import { UpdateEnquiryInput } from './dto/update-enquiry.input.ts';
import { ApplicationModel } from './models/application.model.ts';
import { EnquiryConnection, EnquiryModel } from './models/enquiry.model.ts';

interface EnquiryCreatedPayload {
  enquiryCreated: { enquiryId: string; tenantId: string; isDuplicate: boolean };
}

@UseGuards(GqlAuthGuard, InstituteScopeGuard, AbilityGuard)
@Resolver(() => EnquiryModel)
export class EnquiryResolver {
  constructor(
    private readonly admissionService: AdmissionService,
    private readonly queries: AdmissionQueryService,
  ) {}

  @Query(() => EnquiryConnection, { description: 'List enquiries with filters and pagination' })
  @CheckAbility({ action: 'read', subject: 'Enquiry', rows: 'scoped' })
  async listEnquiries(
    @CurrentReadAccess() access: InstituteReadAccess,
    @Args('filter', { nullable: true }) filter?: EnquiryFilterInput,
  ): Promise<InstanceType<typeof EnquiryConnection>> {
    return this.queries.listEnquiries(filter ?? {}, access);
  }

  @Mutation(() => EnquiryModel, { description: 'Create a pre-admission enquiry' })
  @CheckAbility({ action: 'create', subject: 'Enquiry' })
  async createEnquiry(@Args('input') input: CreateEnquiryInput): Promise<EnquiryModel> {
    return this.admissionService.createEnquiry(input);
  }

  @Mutation(() => EnquiryModel, { description: 'Update an enquiry' })
  @CheckAbility({ action: 'update', subject: 'Enquiry' })
  async updateEnquiry(
    @Args('id', { type: () => ID }) id: string,
    @Args('input') input: UpdateEnquiryInput,
  ): Promise<EnquiryModel> {
    return this.admissionService.updateEnquiry(id, input);
  }

  @Mutation(() => ApplicationModel, { description: 'Convert enquiry to a formal application' })
  @CheckAbility({ action: 'create', subject: 'Application' })
  async convertEnquiryToApplication(
    @Args('enquiryId', { type: () => ID }) enquiryId: string,
    @Args('standardId', { type: () => ID }) standardId: string,
    @Args('academicYearId', { type: () => ID }) academicYearId: string,
  ): Promise<ApplicationModel> {
    return this.admissionService.convertEnquiryToApplication(enquiryId, standardId, academicYearId);
  }

  @Subscription(() => EnquiryModel, {
    description: 'Real-time new enquiry notifications',
    filter: async function (
      this: EnquiryResolver,
      payload: EnquiryCreatedPayload,
      _args: unknown,
      context: AbilityRequestContext,
    ) {
      return (
        context.req.user.scope === 'institute' &&
        payload.enquiryCreated.tenantId === context.req.user.tenantId &&
        this.queries.filterEvent(payload.enquiryCreated.enquiryId, 'Enquiry', context)
      );
    },
    // The event carries ids: the row is read as the subscriber, by the subscriber's own rules.
    resolve: async function (
      this: EnquiryResolver,
      payload: EnquiryCreatedPayload,
      _args: unknown,
      context: AbilityRequestContext,
    ) {
      const { enquiryId, isDuplicate } = payload.enquiryCreated;
      return { ...(await this.queries.enquiryForEvent(enquiryId, context)), isDuplicate };
    },
  })
  @CheckAbility({ action: 'read', subject: 'Enquiry', rows: 'scoped' })
  enquiryCreated() {
    return pubSub.asyncIterableIterator('ENQUIRY.created');
  }
}
