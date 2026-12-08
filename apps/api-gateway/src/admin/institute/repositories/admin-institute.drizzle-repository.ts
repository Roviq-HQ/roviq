import { Inject, Injectable } from '@nestjs/common';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  instituteAffiliationsLive,
  instituteGroupsLive,
  mkAdminCtx,
  resellersLive,
  withAdmin,
} from '@roviq/database';
import { asc, eq, sql } from 'drizzle-orm';
import {
  type AcademicTreeRows,
  readAcademicTreeRows,
} from '../../../institute/management/academic-tree.ts';
import { AdminInstituteRepository } from './admin-institute.repository.ts';
import type { AdminResellerStatusRow } from './types.ts';

@Injectable()
export class AdminInstituteDrizzleRepository extends AdminInstituteRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findReseller(resellerId: string): Promise<AdminResellerStatusRow | null> {
    const rows = await withAdmin(this.db, mkAdminCtx('service:admin-institute'), async (tx) =>
      tx
        .select({
          id: resellersLive.id,
          status: resellersLive.status,
          isActive: resellersLive.isActive,
        })
        .from(resellersLive)
        .where(eq(resellersLive.id, resellerId))
        .limit(1),
    );
    return rows[0] ?? null;
  }

  async instituteGroupExists(groupId: string): Promise<boolean> {
    const rows = await withAdmin(this.db, mkAdminCtx('service:admin-institute'), async (tx) =>
      tx
        .select({ id: instituteGroupsLive.id })
        .from(instituteGroupsLive)
        .where(eq(instituteGroupsLive.id, groupId))
        .limit(1),
    );
    return rows.length > 0;
  }

  async findAcademicTreeRows(instituteId: string): Promise<AcademicTreeRows> {
    return withAdmin(this.db, mkAdminCtx('service:admin-institute'), (tx) =>
      readAcademicTreeRows(tx, instituteId),
    );
  }

  async findPrimaryBoard(instituteId: string): Promise<string | undefined> {
    return withAdmin(this.db, mkAdminCtx('service:admin-institute'), async (tx) => {
      const rows = await tx
        .select({ board: instituteAffiliationsLive.board })
        .from(instituteAffiliationsLive)
        .where(eq(instituteAffiliationsLive.tenantId, instituteId))
        // Undated rows (recorded at request time) rank after dated ones; oldest row breaks ties.
        .orderBy(
          sql`${instituteAffiliationsLive.validFrom} ASC NULLS LAST`,
          asc(instituteAffiliationsLive.createdAt),
        )
        .limit(1);
      return rows[0]?.board ?? undefined;
    });
  }
}
