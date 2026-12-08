import type { InstituteSuspensionSource } from '@roviq/common-types';
import type { InstituteStatus } from '@roviq/database';
import type {
  CreateInstituteData,
  DeletedInstituteRecord,
  InstituteListRecord,
  InstituteRecord,
  InstituteSearchParams,
  InstituteStatistics,
  ResellerInstituteSearchParams,
  UpdateInstituteOwnershipData,
} from './types.ts';

export abstract class InstituteRepository {
  abstract searchByName(query: string): Promise<InstituteRecord[]>;
  abstract findById(id: string): Promise<InstituteRecord | null>;
  abstract findByIdIncludeDeleted(id: string): Promise<InstituteRecord | null>;
  abstract search(
    params: InstituteSearchParams,
  ): Promise<{ records: InstituteListRecord[]; total: number }>;
  abstract create(data: CreateInstituteData): Promise<InstituteRecord>;
  /**
   * Moves the institute out of `from` into any status but SUSPENDED (that is `suspend`) and
   * clears its suspension source. Null when the institute is no longer in status `from`.
   */
  abstract updateStatus(
    id: string,
    from: InstituteStatus,
    to: Exclude<InstituteStatus, 'SUSPENDED'>,
  ): Promise<InstituteRecord | null>;
  /** Null when the institute is no longer in status `from`. */
  abstract suspend(
    id: string,
    from: InstituteStatus,
    source: InstituteSuspensionSource,
  ): Promise<InstituteRecord | null>;
  /** Lifts a suspension set by `source` only. Null when it is not suspended by `source` now. */
  abstract liftSuspension(
    id: string,
    source: InstituteSuspensionSource,
  ): Promise<InstituteRecord | null>;
  /**
   * Hands a suspension over from one source to another without lifting it. Null when the
   * institute is no longer suspended by `from`.
   */
  abstract changeSuspensionSource(
    id: string,
    from: InstituteSuspensionSource,
    to: InstituteSuspensionSource,
  ): Promise<InstituteRecord | null>;
  /** Null when the institute is no longer in status `from`. */
  abstract reject(
    id: string,
    from: InstituteStatus,
    reason: string,
  ): Promise<InstituteRecord | null>;
  /** Platform-admin only: reassign reseller and/or institute group. `null` removes assignment. */
  abstract updateOwnership(
    id: string,
    data: UpdateInstituteOwnershipData,
  ): Promise<InstituteRecord>;
  abstract softDelete(id: string): Promise<void>;
  abstract restore(id: string): Promise<InstituteRecord>;
  /** Soft-deleted institutes, most recently deleted first (at most 200). */
  abstract listDeleted(): Promise<DeletedInstituteRecord[]>;
  abstract searchByReseller(
    resellerId: string,
    params: ResellerInstituteSearchParams,
  ): Promise<{ records: InstituteListRecord[]; total: number }>;
  abstract findByReseller(resellerId: string, id: string): Promise<InstituteRecord | null>;
  abstract statisticsByReseller(
    resellerId: string,
  ): Promise<{ totalInstitutes: number; byStatus: Array<{ key: string; count: number }> }>;

  /** Platform-wide institute statistics (admin scope). */
  abstract statistics(): Promise<InstituteStatistics>;
}
