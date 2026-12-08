import { Injectable, Scope } from '@nestjs/common';
import type { AuthUser } from '@roviq/common-types';
import DataLoader from 'dataloader';
import { InstituteDetailsRepository } from './repositories/institute-details.repository.ts';
import type { InstituteRejectionRecord } from './repositories/types.ts';

type Viewer = Extract<AuthUser, { scope: 'platform' | 'reseller' }>;

/** Rejections of the institutes in one request, one query per batch, as the caller. */
@Injectable({ scope: Scope.REQUEST })
export class InstituteRejectionLoaders {
  private rejections: DataLoader<string, InstituteRejectionRecord | null> | null = null;

  constructor(private readonly details: InstituteDetailsRepository) {}

  rejectionOf(viewer: Viewer): DataLoader<string, InstituteRejectionRecord | null> {
    this.rejections ??= new DataLoader<string, InstituteRejectionRecord | null>(
      async (ids) => {
        const rows =
          viewer.scope === 'reseller'
            ? await this.details.findRejectionsForReseller(viewer, [...ids])
            : await this.details.findRejectionsForPlatform(viewer, [...ids]);
        const byId = new Map(rows.map((row) => [row.instituteId, row]));
        return ids.map((id) => byId.get(id) ?? null);
      },
      // The same request reads the institute again after it was rejected.
      { cache: false },
    );
    return this.rejections;
  }
}
