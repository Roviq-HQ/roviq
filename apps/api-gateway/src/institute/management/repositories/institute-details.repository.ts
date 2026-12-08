import type { PlatformContext, ResellerContext } from '@roviq/common-types';
import type {
  InstituteAffiliationRecord,
  InstituteBrandingRecord,
  InstituteConfigRecord,
  InstituteIdentifierRecord,
  InstituteRejectionRecord,
} from './types.ts';

/**
 * The branding, configuration, identifiers and affiliations of one institute, read as the
 * caller's own database role. Row security decides whether the institute is the caller's: an
 * institute that is not answers with nothing.
 */
export abstract class InstituteDetailsRepository {
  abstract findBranding(instituteId: string): Promise<InstituteBrandingRecord | null>;
  abstract findConfig(instituteId: string): Promise<InstituteConfigRecord | null>;
  abstract findIdentifiers(instituteId: string): Promise<InstituteIdentifierRecord[]>;
  abstract findAffiliations(instituteId: string): Promise<InstituteAffiliationRecord[]>;
  /** The rejections of those among these institutes that are the reseller's own. */
  abstract findRejectionsForReseller(
    ctx: ResellerContext,
    instituteIds: string[],
  ): Promise<InstituteRejectionRecord[]>;
  abstract findRejectionsForPlatform(
    ctx: PlatformContext,
    instituteIds: string[],
  ): Promise<InstituteRejectionRecord[]>;
}
