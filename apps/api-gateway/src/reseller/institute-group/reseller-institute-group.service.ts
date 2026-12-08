import { Injectable } from '@nestjs/common';
import type { CreateInstituteGroupInput } from '../../institute/institute-group/dto/create-institute-group.input.ts';
import { InstituteGroupService } from '../../institute/institute-group/institute-group.service.ts';
import type { ResellerInstituteGroupFilterInput } from './dto/reseller-institute-group-filter.input.ts';

@Injectable()
export class ResellerInstituteGroupService {
  constructor(private readonly groupService: InstituteGroupService) {}

  async create(resellerId: string, input: CreateInstituteGroupInput) {
    return this.groupService.create(input, resellerId);
  }

  async list(resellerId: string, filter: ResellerInstituteGroupFilterInput) {
    return this.groupService.searchForReseller(resellerId, filter);
  }

  async findById(resellerId: string, id: string) {
    return this.groupService.findForReseller(resellerId, id);
  }

  async addInstitute(resellerId: string, instituteId: string, groupId: string) {
    return this.groupService.addInstituteToGroupForReseller(resellerId, instituteId, groupId);
  }

  async removeInstitute(resellerId: string, instituteId: string) {
    return this.groupService.removeInstituteFromGroupForReseller(resellerId, instituteId);
  }
}
