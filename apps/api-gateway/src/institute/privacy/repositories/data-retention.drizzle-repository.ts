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
import { and, count, eq, isNotNull, sql } from 'drizzle-orm';
import { applicationsDue, enquiriesDue } from '../../data-erasure/retention-rows';
import { DataRetentionRepository } from './data-retention.repository';
import type { DataRetentionPreviewRecord, DataRetentionRecord } from './types';

async function read(tx: DrizzleDB, tenantId: string): Promise<DataRetentionRecord> {
  const [config] = await tx
    .select({ dataRetention: instituteConfigsLive.dataRetention })
    .from(instituteConfigsLive)
    .where(eq(instituteConfigsLive.tenantId, tenantId));
  const [erasedEnquiries] = await tx
    .select({ n: count() })
    .from(enquiries) // allow-base-read: a deleted enquiry is erased too
    .where(and(eq(enquiries.tenantId, tenantId), isNotNull(enquiries.personalDataErasedAt)));
  const [erasedApplications] = await tx
    .select({ n: count() })
    .from(admissionApplications) // allow-base-read: a deleted application is erased too
    .where(
      and(
        eq(admissionApplications.tenantId, tenantId),
        isNotNull(admissionApplications.personalDataErasedAt),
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
      const dueEnquiries = enquiriesDue(retention.closedEnquiryMonths, clock);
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

  save(ctx: InstituteContext, retention: DataRetention): Promise<DataRetentionRecord> {
    const fields = { dataRetention: retention, updatedBy: ctx.userId };
    return withTenant(this.db, ctx, async (tx) => {
      await tx
        .insert(instituteConfigs)
        .values({ tenantId: ctx.tenantId, ...fields, createdBy: ctx.userId })
        .onConflictDoUpdate({
          target: instituteConfigs.tenantId,
          // The unique index is partial; ON CONFLICT matches it only with the same predicate.
          targetWhere: sql`${instituteConfigs.deletedAt} IS NULL`,
          set: fields,
        });
      return read(tx, ctx.tenantId);
    });
  }
}
