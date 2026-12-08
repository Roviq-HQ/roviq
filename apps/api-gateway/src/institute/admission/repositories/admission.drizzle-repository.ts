import { Inject, Injectable } from '@nestjs/common';
import { type AdmissionApplicationStatus, RETENTION_ENQUIRY_STATUSES } from '@roviq/common-types';
import {
  academicYearsLive,
  admissionApplications,
  admissionApplicationsLive,
  DRIZZLE_DB,
  type DrizzleDB,
  enquiries,
  enquiriesLive,
  membershipsLive,
  mkInstituteCtx,
  namedColumns,
  sectionsLive,
  standardsLive,
  withTenant,
} from '@roviq/database';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { lockSectionForPlacement } from '../../student/repositories/section-strength.ts';
import type { SectionCapacityRecord } from '../../student/repositories/types.ts';
import { APPLICATION_COLUMNS, toApplicationModel, toEnquiryModel } from '../admission-records.ts';
import { nextEnquiryNumber } from '../enquiry-number.sequence.ts';
import { AdmissionRepository } from './admission.repository.ts';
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

const ORIGIN = 'service:admission';

@Injectable()
export class AdmissionDrizzleRepository extends AdmissionRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async hasDuplicateEnquiry(
    tenantId: string,
    parentPhone: string,
    classRequested: string,
  ): Promise<boolean> {
    const duplicates = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .select({ id: enquiriesLive.id })
        .from(enquiriesLive)
        .where(
          and(
            eq(enquiriesLive.parentPhone, parentPhone),
            eq(enquiriesLive.classRequested, classRequested),
          ),
        )
        .limit(1);
    });
    return duplicates.length > 0;
  }

  async createEnquiry(
    tenantId: string,
    actorId: string,
    data: NewEnquiryData,
  ): Promise<EnquiryRecord> {
    const rows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      const enquiryNumber = await nextEnquiryNumber(tx, tenantId);
      return tx
        .insert(enquiries)
        .values({
          tenantId,
          enquiryNumber,
          ...data,
          createdBy: actorId,
          updatedBy: actorId,
        })
        .returning();
    });
    return toEnquiryModel(rows[0]);
  }

  async updateEnquiry(
    tenantId: string,
    id: string,
    updates: EnquiryUpdate,
  ): Promise<EnquiryUpdateResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      // Locked against the retention job, which skips it until this commits.
      const [current] = await tx
        .select({ status: enquiries.status, erasedAt: enquiries.personalDataErasedAt })
        .from(enquiries) // allow-base-read: the row that is written, locked
        .where(eq(enquiries.id, id))
        .for('update');
      if (!current) return { kind: 'not_found' };
      const reopens =
        updates.status !== undefined &&
        updates.status !== current.status &&
        !RETENTION_ENQUIRY_STATUSES.some((closed) => closed === updates.status);
      if (current.erasedAt && reopens) return { kind: 'erased' };
      const rows = await tx.update(enquiries).set(updates).where(eq(enquiries.id, id)).returning();
      return { kind: 'ok', row: toEnquiryModel(rows[0]) };
    });
  }

  async findEnquiry(tenantId: string, id: string): Promise<EnquiryRecord | null> {
    const rows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx.select().from(enquiriesLive).where(eq(enquiriesLive.id, id)).limit(1);
    });
    return rows[0] ? toEnquiryModel(rows[0]) : null;
  }

  async convertEnquiry(
    tenantId: string,
    actorId: string,
    data: EnquiryConversionData,
  ): Promise<EnquiryConversionResult> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      // The form was copied from the enquiry: not from one the retention job erased since.
      const [enquiry] = await tx
        .select({ erasedAt: enquiries.personalDataErasedAt })
        .from(enquiries) // allow-base-read: the row that is written, locked
        .where(eq(enquiries.id, data.enquiryId))
        .for('update');
      if (enquiry?.erasedAt) return { kind: 'erased' };
      const apps = await tx
        .insert(admissionApplications)
        .values({ tenantId, ...data.application, createdBy: actorId, updatedBy: actorId })
        .returning();

      await tx
        .update(enquiries)
        .set({
          status: data.enquiryStatus,
          convertedToApplicationId: apps[0].id,
          updatedBy: actorId,
        })
        .where(eq(enquiries.id, data.enquiryId));

      return { kind: 'ok', row: toApplicationModel(apps[0]) };
    });
  }

  async userIsMember(tenantId: string, userId: string): Promise<boolean> {
    const rows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .select({ id: membershipsLive.id })
        .from(membershipsLive)
        .where(eq(membershipsLive.userId, userId))
        .limit(1);
    });
    return rows.length > 0;
  }

  async standardExists(tenantId: string, standardId: string): Promise<boolean> {
    const standardRows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .select({ id: standardsLive.id })
        .from(standardsLive)
        .where(eq(standardsLive.id, standardId))
        .limit(1);
    });
    return standardRows.length > 0;
  }

  async findAcademicYear(
    tenantId: string,
    academicYearId: string,
  ): Promise<{ isActive: boolean } | null> {
    const yearRows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .select({ id: academicYearsLive.id, isActive: academicYearsLive.isActive })
        .from(academicYearsLive)
        .where(eq(academicYearsLive.id, academicYearId))
        .limit(1);
    });
    return yearRows[0] ? { isActive: yearRows[0].isActive } : null;
  }

  async createApplication(
    tenantId: string,
    actorId: string,
    data: NewApplicationData,
  ): Promise<ApplicationRecord> {
    const rows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .insert(admissionApplications)
        .values({ tenantId, ...data, createdBy: actorId, updatedBy: actorId })
        .returning();
    });
    return toApplicationModel(rows[0]);
  }

  async findApplicationOfferState(
    tenantId: string,
    id: string,
  ): Promise<ApplicationOfferState | null> {
    const current = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .select({
          status: admissionApplicationsLive.status,
          offerExpiresAt: admissionApplicationsLive.offerExpiresAt,
        })
        .from(admissionApplicationsLive)
        .where(eq(admissionApplicationsLive.id, id))
        .limit(1);
    });
    return current[0] ?? null;
  }

  async updateApplicationIfStatus(
    tenantId: string,
    id: string,
    expectedStatus: AdmissionApplicationStatus,
    updates: ApplicationUpdate,
    offerOpenAt?: Date,
  ): Promise<ApplicationRecord | null> {
    const rows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .update(admissionApplications)
        .set(updates)
        .where(
          and(
            eq(admissionApplications.id, id),
            eq(admissionApplications.status, expectedStatus),
            offerOpenAt
              ? or(
                  isNull(admissionApplications.offerExpiresAt),
                  gt(admissionApplications.offerExpiresAt, offerOpenAt),
                )
              : undefined,
          ),
        )
        .returning(namedColumns(admissionApplications, APPLICATION_COLUMNS));
    });
    return rows[0] ? toApplicationModel(rows[0]) : null;
  }

  async sectionInStandard(
    tenantId: string,
    sectionId: string,
    standardId: string,
  ): Promise<boolean> {
    const section = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), async (tx) => {
      return tx
        .select({ id: sectionsLive.id })
        .from(sectionsLive)
        .where(and(eq(sectionsLive.id, sectionId), eq(sectionsLive.standardId, standardId)))
        .limit(1);
    });
    return section.length > 0;
  }

  async sectionCapacity(
    tenantId: string,
    sectionId: string,
  ): Promise<SectionCapacityRecord | null> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), (tx) =>
      lockSectionForPlacement(tx, sectionId),
    );
  }
}
