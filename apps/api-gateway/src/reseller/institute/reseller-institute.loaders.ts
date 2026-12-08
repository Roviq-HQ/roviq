import { Injectable, Scope } from '@nestjs/common';
import type { ResellerContext } from '@roviq/common-types';
import DataLoader from 'dataloader';
import { InstituteGroupService } from '../../institute/institute-group/institute-group.service.ts';
import type { InstituteGroupRecord } from '../../institute/institute-group/repositories/types.ts';

/** Groups of the institutes in one request, one query per batch, as the calling reseller. */
@Injectable({ scope: Scope.REQUEST })
export class ResellerInstituteLoaders {
  private groups: DataLoader<string, InstituteGroupRecord | null> | null = null;

  constructor(private readonly groupService: InstituteGroupService) {}

  groupOf(ctx: ResellerContext): DataLoader<string, InstituteGroupRecord | null> {
    this.groups ??= new DataLoader<string, InstituteGroupRecord | null>(
      async (ids) => {
        const rows = await this.groupService.findByIdsForReseller(ctx.resellerId, [...ids]);
        const byId = new Map(rows.map((row) => [row.id, row]));
        return ids.map((id) => byId.get(id) ?? null);
      },
      // The same request reads the institute again after a mutation changed its group.
      { cache: false },
    );
    return this.groups;
  }
}
