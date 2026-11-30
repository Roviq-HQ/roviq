import { type DataRetention, dataRetentionSchema } from '@roviq/common-types';
import {
  admissionApplications,
  applicationDocumentFiles,
  applicationDocuments,
  type DrizzleDB,
  enquiries,
  instituteConfigs,
  instituteConfigsLive,
  institutesLive,
  mkAdminCtx,
  mkInstituteCtx,
  SYSTEM_USER_ID,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  applicationsDue,
  ERASED_APPLICATION,
  ERASED_ENQUIRY,
  enquiriesDue,
  type RetentionClock,
} from './retention-rows';

const ORIGIN = 'workflow:data-retention';

export interface UnpurgedPage {
  id: string;
  fileId: string;
}

/** Queries of the retention job. Built by the worker; no request reaches it. */
export class RetentionErasureRepository {
  constructor(private readonly db: DrizzleDB) {}

  /** Institutes with a period set. Reads across institutes; ids only. */
  async tenantsWithRetention(): Promise<string[]> {
    const rows = await withAdmin(this.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({ tenantId: instituteConfigsLive.tenantId })
        .from(instituteConfigsLive)
        .innerJoin(institutesLive, eq(institutesLive.id, instituteConfigsLive.tenantId))
        .where(
          sql`num_nonnulls(${instituteConfigsLive.dataRetention}->>'closedEnquiryMonths', ${instituteConfigsLive.dataRetention}->>'nonAdmittedApplicationDays') > 0`,
        )
        .orderBy(asc(instituteConfigsLive.tenantId)),
    );
    return rows.map((row) => row.tenantId);
  }

  /** Overwrites the personal columns of up to `limit` enquiries; 0 when the period is off. */
  eraseEnquiries(tenantId: string, now: Date, limit: number): Promise<number> {
    return this.asInstitute(tenantId, async (tx) => {
      const setting = await this.lockSetting(tx, tenantId, now);
      const due = setting && enquiriesDue(setting.closedEnquiryMonths, setting.clock);
      if (!due) return 0;
      const picked = await tx
        .select({ id: enquiries.id })
        .from(enquiries) // allow-base-read: a deleted enquiry holds the same personal data
        .where(and(eq(enquiries.tenantId, tenantId), due))
        .orderBy(asc(enquiries.closedAt), asc(enquiries.id))
        .limit(limit)
        .for('update', { skipLocked: true });
      if (picked.length === 0) return 0;
      const rows = await tx
        .update(enquiries)
        .set({
          ...ERASED_ENQUIRY,
          personalDataErasedAt: now,
          updatedBy: SYSTEM_USER_ID,
          version: sql`${enquiries.version} + 1`,
        })
        .where(
          inArray(
            enquiries.id,
            picked.map((row) => row.id),
          ),
        )
        .returning({ id: enquiries.id });
      return rows.length;
    });
  }

  /**
   * Empties up to `limit` applications and detaches their documents; 0 when the period is off.
   * The detached files are purged afterwards (`unpurgedPages`).
   */
  eraseApplications(tenantId: string, now: Date, limit: number): Promise<number> {
    return this.asInstitute(tenantId, async (tx) => {
      const setting = await this.lockSetting(tx, tenantId, now);
      const due = setting && applicationsDue(setting.nonAdmittedApplicationDays, setting.clock);
      if (!due) return 0;
      const picked = await tx
        .select({ id: admissionApplications.id })
        .from(admissionApplications) // allow-base-read: a deleted application holds the same personal data
        .where(and(eq(admissionApplications.tenantId, tenantId), due))
        .orderBy(asc(admissionApplications.closedAt), asc(admissionApplications.id))
        .limit(limit)
        .for('update', { skipLocked: true });
      if (picked.length === 0) return 0;
      const ids = picked.map((row) => row.id);

      const detached = {
        deletedAt: now,
        deletedBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
      };
      const documents = tx
        .select({ id: applicationDocuments.id })
        .from(applicationDocuments) // allow-base-read: pages of a document removed earlier count too
        .where(inArray(applicationDocuments.applicationId, ids));
      await tx
        .update(applicationDocumentFiles)
        .set({ ...detached, version: sql`${applicationDocumentFiles.version} + 1` })
        .where(
          and(
            inArray(applicationDocumentFiles.documentId, documents),
            isNull(applicationDocumentFiles.deletedAt),
          ),
        );
      // A document removed earlier keeps its own time and author; only its text goes.
      await tx
        .update(applicationDocuments)
        .set({
          deletedAt: sql`COALESCE(${applicationDocuments.deletedAt}, ${now.toISOString()}::timestamptz)`,
          deletedBy: sql`COALESCE(${applicationDocuments.deletedBy}, ${SYSTEM_USER_ID}::uuid)`,
          rejectionReason: null,
          updatedBy: SYSTEM_USER_ID,
          version: sql`${applicationDocuments.version} + 1`,
        })
        .where(inArray(applicationDocuments.applicationId, ids));
      const rows = await tx
        .update(admissionApplications)
        .set({
          ...ERASED_APPLICATION,
          personalDataErasedAt: now,
          updatedBy: SYSTEM_USER_ID,
          version: sql`${admissionApplications.version} + 1`,
        })
        .where(inArray(admissionApplications.id, ids))
        .returning({ id: admissionApplications.id });
      return rows.length;
    });
  }

  /**
   * Detached pages of erased applications whose file still exists: a purge removes the page with
   * its file, so a run that stopped half way is finished by the next one.
   */
  unpurgedPages(tenantId: string, afterId: string | null, limit: number): Promise<UnpurgedPage[]> {
    return this.asInstitute(tenantId, (tx) =>
      tx
        .select({ id: applicationDocumentFiles.id, fileId: applicationDocumentFiles.fileId })
        .from(applicationDocumentFiles) // allow-base-read: detached pages are deleted rows
        .innerJoin(
          applicationDocuments, // allow-base-read: their documents are too
          eq(applicationDocuments.id, applicationDocumentFiles.documentId),
        )
        .innerJoin(
          admissionApplications, // allow-base-read: a deleted application is erased as well
          eq(admissionApplications.id, applicationDocuments.applicationId),
        )
        .where(
          and(
            eq(applicationDocumentFiles.tenantId, tenantId),
            isNotNull(applicationDocumentFiles.deletedAt),
            isNotNull(admissionApplications.personalDataErasedAt),
            afterId ? gt(applicationDocumentFiles.id, afterId) : undefined,
          ),
        )
        .orderBy(asc(applicationDocumentFiles.id))
        .limit(limit),
    );
  }

  private asInstitute<T>(tenantId: string, work: (tx: DrizzleDB) => Promise<T>): Promise<T> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), work);
  }

  /**
   * The setting, locked until the commit: switching a period off waits for the batch that is
   * running, and no batch after it erases anything. Null when there is no valid setting.
   */
  private async lockSetting(
    tx: DrizzleDB,
    tenantId: string,
    now: Date,
  ): Promise<(DataRetention & { clock: RetentionClock }) | null> {
    const [config] = await tx
      .select({ dataRetention: instituteConfigs.dataRetention })
      .from(instituteConfigs) // allow-base-read: the row is locked; the filter is the view's
      .where(and(eq(instituteConfigs.tenantId, tenantId), isNull(instituteConfigs.deletedAt)))
      .for('share');
    const parsed = dataRetentionSchema.safeParse(config?.dataRetention);
    if (!parsed.success) return null;
    const [institute] = await tx
      .select({ timezone: institutesLive.timezone })
      .from(institutesLive)
      .where(eq(institutesLive.id, tenantId));
    if (!institute) return null;
    return { ...parsed.data, clock: { now, timezone: institute.timezone } };
  }
}
