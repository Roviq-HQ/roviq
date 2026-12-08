import { Inject, Injectable } from '@nestjs/common';
import type { ResellerContext } from '@roviq/common-types';
import { DRIZZLE_DB, type DrizzleDB, institutesLive, withReseller } from '@roviq/database';
import { eq } from 'drizzle-orm';
import {
  type AcademicTreeRows,
  readAcademicTreeRows,
} from '../../../institute/management/academic-tree.ts';
import { ResellerAcademicRepository } from './reseller-academic.repository.ts';

@Injectable()
export class ResellerAcademicDrizzleRepository extends ResellerAcademicRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findAcademicTreeRows(
    ctx: ResellerContext,
    instituteId: string,
  ): Promise<AcademicTreeRows | null> {
    return withReseller(this.db, ctx, async (tx) => {
      const [institute] = await tx
        .select({ id: institutesLive.id })
        .from(institutesLive)
        .where(eq(institutesLive.id, instituteId))
        .limit(1);
      return institute ? readAcademicTreeRows(tx, instituteId) : null;
    });
  }
}
