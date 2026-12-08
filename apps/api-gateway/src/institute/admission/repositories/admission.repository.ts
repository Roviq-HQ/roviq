import type { AdmissionApplicationStatus } from '@roviq/common-types';
import type { SectionCapacityRecord } from '../../student/repositories/types.ts';
import type {
  ApplicationOfferState,
  ApplicationRecord,
  ApplicationUpdate,
  EnquiryConversionData,
  EnquiryConversionResult,
  EnquiryRecord,
  EnquiryUpdate,
  EnquiryUpdateResult,
  NewApplicationData,
  NewEnquiryData,
} from './types.ts';

export abstract class AdmissionRepository {
  /** A live enquiry with the same parent phone and class. */
  abstract hasDuplicateEnquiry(
    tenantId: string,
    parentPhone: string,
    classRequested: string,
  ): Promise<boolean>;
  /** Takes the next `ENQ-000123` number and inserts the enquiry, in one transaction. */
  abstract createEnquiry(
    tenantId: string,
    actorId: string,
    data: NewEnquiryData,
  ): Promise<EnquiryRecord>;
  /** An erased enquiry keeps its status, or becomes one of `RETENTION_ENQUIRY_STATUSES`. */
  abstract updateEnquiry(
    tenantId: string,
    id: string,
    updates: EnquiryUpdate,
  ): Promise<EnquiryUpdateResult>;
  abstract findEnquiry(tenantId: string, id: string): Promise<EnquiryRecord | null>;
  /** Inserts the application and points the enquiry at it, in one transaction. */
  abstract convertEnquiry(
    tenantId: string,
    actorId: string,
    data: EnquiryConversionData,
  ): Promise<EnquiryConversionResult>;

  /** Whether the user holds a membership of the institute. */
  abstract userIsMember(tenantId: string, userId: string): Promise<boolean>;
  abstract standardExists(tenantId: string, standardId: string): Promise<boolean>;
  abstract findAcademicYear(
    tenantId: string,
    academicYearId: string,
  ): Promise<{ isActive: boolean } | null>;
  abstract createApplication(
    tenantId: string,
    actorId: string,
    data: NewApplicationData,
  ): Promise<ApplicationRecord>;
  abstract findApplicationOfferState(
    tenantId: string,
    id: string,
  ): Promise<ApplicationOfferState | null>;
  /**
   * Writes only while the status is still `expectedStatus`; null when a concurrent writer moved it.
   * With `offerOpenAt` it also writes nothing when the offer's deadline is at or before that time.
   */
  abstract updateApplicationIfStatus(
    tenantId: string,
    id: string,
    expectedStatus: AdmissionApplicationStatus,
    updates: ApplicationUpdate,
    offerOpenAt?: Date,
  ): Promise<ApplicationRecord | null>;
  abstract sectionInStandard(
    tenantId: string,
    sectionId: string,
    standardId: string,
  ): Promise<boolean>;
  /** The section's strength and the institute's norms as they are now; null when it is gone. */
  abstract sectionCapacity(
    tenantId: string,
    sectionId: string,
  ): Promise<SectionCapacityRecord | null>;
}
