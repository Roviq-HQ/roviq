import type { GrievanceStatus, InstituteContext } from '@roviq/common-types';
import type {
  GrievancePage,
  GrievanceQuery,
  GrievanceRecord,
  GrievanceTransitionResult,
  OwnGrievanceRecord,
  RaiseGrievanceData,
  RaiseGrievanceResult,
} from './types.ts';

export abstract class GrievanceRepository {
  /**
   * Stores a grievance of the caller. The student must be the caller's linked child or the
   * caller's own profile. One member's requests run one after the other, so two at once cannot
   * both pass the limit.
   */
  abstract raise(ctx: InstituteContext, data: RaiseGrievanceData): Promise<RaiseGrievanceResult>;
  /** The caller's own, the newest 100, without a student the caller is no longer linked to. */
  abstract listOwn(ctx: InstituteContext): Promise<OwnGrievanceRecord[]>;
  /** Every grievance of the institute, newest first. */
  abstract list(ctx: InstituteContext, query: GrievanceQuery): Promise<GrievancePage>;
  abstract findById(ctx: InstituteContext, id: string): Promise<GrievanceRecord | null>;
  abstract start(ctx: InstituteContext, id: string): Promise<GrievanceTransitionResult>;
  /** `from`: the statuses an answer may be given in. */
  abstract resolve(
    ctx: InstituteContext,
    id: string,
    response: string,
    from: readonly GrievanceStatus[],
  ): Promise<GrievanceTransitionResult>;
}
