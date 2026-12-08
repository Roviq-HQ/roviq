import { Injectable } from '@nestjs/common';
import { AbilityFactory, type AbilityRequestContext, type InstituteReadAccess } from '@roviq/casl';
import { BusinessException, ErrorCode } from '@roviq/common-types';
import { AdmissionReadRepository } from './admission-read.repository.ts';
import type { AdmissionStatisticsFilterInput } from './dto/admission-statistics-filter.input.ts';
import type { ApplicationFilterInput, EnquiryFilterInput } from './dto/enquiry-filter.input.ts';

@Injectable()
export class AdmissionQueryService {
  constructor(
    private readonly repository: AdmissionReadRepository,
    private readonly abilities: AbilityFactory,
  ) {}
  listEnquiries(filter: EnquiryFilterInput, access: InstituteReadAccess) {
    return this.repository.listEnquiries(filter, access);
  }
  listApplications(filter: ApplicationFilterInput, access: InstituteReadAccess) {
    return this.repository.listApplications(filter, access);
  }
  getApplication(id: string, access: InstituteReadAccess) {
    return this.repository.getApplication(id, access);
  }
  statistics(access: InstituteReadAccess, filter?: AdmissionStatisticsFilterInput) {
    return this.repository.statistics(access, filter);
  }
  async filterEvent(
    id: string,
    subject: 'Enquiry' | 'Application',
    context: AbilityRequestContext,
  ) {
    if (context.req.user.scope !== 'institute') return false;
    const ability = await this.abilities.createForUser(context.req.user);
    context.req.ability = ability;
    return this.repository.isVisible(id, subject, { user: context.req.user, ability });
  }

  /** The enquiry of an event, read as the subscriber; ENQUIRY_NOT_FOUND when they may not see it. */
  async enquiryForEvent(id: string, context: AbilityRequestContext) {
    const { user } = context.req;
    if (user.scope !== 'institute') {
      throw new BusinessException(ErrorCode.ENQUIRY_NOT_FOUND, 'Enquiry not found');
    }
    const ability = await this.abilities.createForUser(user);
    return this.repository.getEnquiry(id, { user, ability });
  }
}
