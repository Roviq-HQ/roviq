import type { ResellerContext } from '@roviq/common-types';
import type { AcademicTreeRows } from '../../../institute/management/academic-tree.ts';

export abstract class ResellerAcademicRepository {
  /** Null when the institute is not one of the reseller's. */
  abstract findAcademicTreeRows(
    ctx: ResellerContext,
    instituteId: string,
  ): Promise<AcademicTreeRows | null>;
}
