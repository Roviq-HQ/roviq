import { Inject, Injectable } from '@nestjs/common';
import { DATA_RETENTION_OFF, type DataRetention, type InstituteContext } from '@roviq/common-types';
import {
  admissionApplications,
  DRIZZLE_DB,
  type DrizzleDB,
  enquiries,
  instituteConfigs,
  instituteConfigsLive,
  institutesLive,
  withTenant,
} from '@roviq/database';
import { and, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { applicationsDue, enquiriesDue } from '../../data-erasure/retention-rows.ts';
import { DataRetentionRepository } from './data-retention.repository.ts';
import type {
  DataRetentionPreviewRecord,
  DataRetentionRecord,
  DataRetentionSaveResult,
} from './types.ts';

async function read(tx: DrizzleDB, tenantId: string): Promise<DataRetentionRecord> {
  const [config] = await tx
    .select({ dataRetention: instituteConfigsLive.dataRetention })
    .from(instituteConfigsLive)
    .where(eq(instituteConfigsLive.tenantId, tenantId));
  const [erasedEnquiries] = await tx
    .select({ n: count() })
    .from(enquiries) // allow-base-read: a deleted enquiry is erased too
    .where(
      and(
        eq(enquiries.tenantId, tenantId),
        isNotNull(enquiries.personalDataErasedAt),
        // What a family's own request erased led to a student; the job never touches those.
        sql`NOT EXISTS (
          SELECT 1 FROM admission_applications a
           WHERE a.tenant_id = enquiries.tenant_id
             AND (a.enquiry_id = enquiries.id OR a.id = enquiries.converted_to_application_id)
             AND a.student_profile_id IS NOT NULL
        )`,
      ),
    );
  const [erasedApplications] = await tx
    .select({ n: count() })
    .from(admissionApplications) // allow-base-read: a deleted application is erased too
    .where(
      and(
        eq(admissionApplications.tenantId, tenantId),
        isNotNull(admissionApplications.personalDataErasedAt),
        isNull(admissionApplications.studentProfileId),
      ),
    );
  return {
    ...DATA_RETENTION_OFF,
    ...config?.dataRetention,
    erasedEnquiries: erasedEnquiries?.n ?? 0,
    erasedApplications: erasedApplications?.n ?? 0,
  };
}

@Injectable()
export class DataRetentionDrizzleRepository extends DataRetentionRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  find(ctx: InstituteContext): Promise<DataRetentionRecord> {
    return withTenant(this.db, ctx, (tx) => read(tx, ctx.tenantId));
  }

  preview(ctx: InstituteContext, retention: DataRetention): Promise<DataRetentionPreviewRecord> {
    const { tenantId } = ctx;
    return withTenant(this.db, ctx, async (tx) => {
      const [institute] = await tx
        .select({ timezone: institutesLive.timezone })
        .from(institutesLive)
        .where(eq(institutesLive.id, tenantId));
      if (!institute) return { enquiries: 0, applications: 0 };
      const clock = { now: new Date(), timezone: institute.timezone };
      const dueEnquiries = enquiriesDue(retention, clock);
      const dueApplications = applicationsDue(retention.nonAdmittedApplicationDays, clock);
      const [enquiryCount] = dueEnquiries
        ? await tx
            .select({ n: count() })
            .from(enquiries) // allow-base-read: the job erases deleted enquiries too
            .where(and(eq(enquiries.tenantId, tenantId), dueEnquiries))
        : [];
      const [applicationCount] = dueApplications
        ? await tx
            .select({ n: count() })
            .from(admissionApplications) // allow-base-read: the job erases deleted applications too
            .where(and(eq(admissionApplications.tenantId, tenantId), dueApplications))
        : [];
      return { enquiries: enquiryCount?.n ?? 0, applications: applicationCount?.n ?? 0 };
    });
  }

  save(
    ctx: InstituteContext,
    retention: DataRetention,
    expected: DataRetention,
  ): Promise<DataRetentionSaveResult> {
    return withTenant(this.db, ctx, async (tx) => {
      const { tenantId, userId } = ctx;
      await tx
        .insert(instituteConfigs)
        .values({ tenantId, createdBy: userId, updatedBy: userId })
        .onConflictDoNothing({
          target: instituteConfigs.tenantId,
          // The unique index is partial; ON CONFLICT matches it only with the same predicate.
          where: sql`${instituteConfigs.deletedAt} IS NULL`,
        });
      const live = and(eq(instituteConfigs.tenantId, tenantId), isNull(instituteConfigs.deletedAt));
      const [config] = await tx
        .select({ dataRetention: instituteConfigs.dataRetention })
        .from(instituteConfigs) // allow-base-read: the row is locked; the filter is the view's
        .where(live)
        .for('update');
      const stored = { ...DATA_RETENTION_OFF, ...config?.dataRetention };
      if (
        stored.closedEnquiryMonths !== expected.closedEnquiryMonths ||
        stored.nonAdmittedApplicationDays !== expected.nonAdmittedApplicationDays
      ) {
        return { kind: 'changed' };
      }
      await tx
        .update(instituteConfigs)
        .set({ dataRetention: retention, updatedBy: userId })
        .where(live);
      return { kind: 'saved', row: await read(tx, tenantId) };
    });
  }
}
