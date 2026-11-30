import {
  ERASURE_ROW_KEYS,
  type ErasureReport,
  type ErasureReportItem,
  type ErasureRowKey,
} from '@roviq/common-types';
import {
  type DrizzleDB,
  dataErasureRequests,
  mkAdminCtx,
  mkInstituteCtx,
  SYSTEM_USER_ID,
  studentProfiles,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { ERASERS, type ErasureOutcome, type ErasureStep, type ErasureSubject } from './erasers';

const ORIGIN = 'workflow:data-erasure';
const EMPTY_REPORT: ErasureReport = { items: [], filesRemoved: 0 };

/** Ids and keys only: Temporal keeps what an activity returns. */
export interface ErasureRunInfo {
  studentProfileId: string;
  items: ErasureRowKey[];
}

/** Queries of the erasure run. Built by the worker; no request reaches it. */
export class ErasureRepository {
  constructor(private readonly db: DrizzleDB) {}

  /** Starts or continues the run; null when the request is not approved (any more). */
  async begin(tenantId: string, requestId: string): Promise<ErasureRunInfo | null> {
    return this.asInstitute(tenantId, async (tx) => {
      await tx
        .update(dataErasureRequests)
        .set({
          status: 'IN_PROGRESS',
          startedAt: new Date(),
          failureCode: null,
          updatedBy: SYSTEM_USER_ID,
          version: sql`${dataErasureRequests.version} + 1`,
        })
        .where(
          and(
            this.own(tenantId, requestId),
            inArray(dataErasureRequests.status, ['APPROVED', 'FAILED']),
          ),
        );
      const run = await this.lockRun(tx, tenantId, requestId);
      return run && { studentProfileId: run.studentProfileId, items: run.items };
    });
  }

  /**
   * Erases one row of the catalog, each step in its own transaction with its report and the files
   * it detached. A second run finds nothing left and adds nothing.
   */
  async erase(tenantId: string, requestId: string, key: ErasureRowKey): Promise<void> {
    for (const [index, step] of ERASERS[key].entries()) {
      await this.inStep(tenantId, step, async (tx) => {
        const run = await this.lockRun(tx, tenantId, requestId);
        // Only what was fixed at approval, and only while the run is on.
        if (!run?.items.includes(key)) throw new Error(`${key} is not part of this run`);
        const done = await step.run(tx, await this.subject(tx, tenantId, run.studentProfileId));
        await tx
          .update(dataErasureRequests)
          .set({
            report: withOutcome(run.report, key, done, index === 0),
            pendingFileIds: [...new Set([...run.pendingFileIds, ...done.fileIds])],
            updatedBy: SYSTEM_USER_ID,
          })
          .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'IN_PROGRESS')));
      });
    }
  }

  /** Files the run detached and has not removed yet. */
  async pendingFiles(tenantId: string, requestId: string): Promise<string[]> {
    return this.asInstitute(
      tenantId,
      async (tx) => (await this.lockRun(tx, tenantId, requestId))?.pendingFileIds ?? [],
    );
  }

  async fileGone(
    tenantId: string,
    requestId: string,
    fileId: string,
    removed: boolean,
  ): Promise<void> {
    await this.asInstitute(tenantId, async (tx) => {
      const run = await this.lockRun(tx, tenantId, requestId);
      if (!run?.pendingFileIds.includes(fileId)) return;
      await tx
        .update(dataErasureRequests)
        .set({
          pendingFileIds: run.pendingFileIds.filter((id) => id !== fileId),
          report: { ...run.report, filesRemoved: run.report.filesRemoved + (removed ? 1 : 0) },
          updatedBy: SYSTEM_USER_ID,
        })
        .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'IN_PROGRESS')));
    });
  }

  /**
   * Completes the run; the database refuses it while a file is left. Returns the report also when
   * an earlier attempt completed it, null when the request is in no run.
   */
  async complete(
    tenantId: string,
    requestId: string,
  ): Promise<{ studentProfileId: string; report: ErasureReport } | null> {
    return this.asInstitute(tenantId, async (tx) => {
      const run = await this.lockRun(tx, tenantId, requestId);
      if (run) {
        await tx
          .update(dataErasureRequests)
          .set({
            status: 'COMPLETED',
            completedAt: new Date(),
            report: withUnticked(run.report, run.items),
            updatedBy: SYSTEM_USER_ID,
            version: sql`${dataErasureRequests.version} + 1`,
          })
          .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'IN_PROGRESS')));
      }
      const [row] = await tx
        .select({
          studentProfileId: dataErasureRequests.studentProfileId,
          report: dataErasureRequests.report,
        })
        .from(dataErasureRequests) // allow-base-read: the run's own row, as it was locked
        .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'COMPLETED')));
      return row
        ? { studentProfileId: row.studentProfileId, report: row.report ?? EMPTY_REPORT }
        : null;
    });
  }

  /** The student's id when the run was failed now or before; null when the request is in no run. */
  async fail(tenantId: string, requestId: string, failureCode: string): Promise<string | null> {
    return this.asInstitute(tenantId, async (tx) => {
      await tx
        .update(dataErasureRequests)
        .set({
          status: 'FAILED',
          failureCode,
          updatedBy: SYSTEM_USER_ID,
          version: sql`${dataErasureRequests.version} + 1`,
        })
        .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'IN_PROGRESS')));
      const [row] = await tx
        .select({ studentProfileId: dataErasureRequests.studentProfileId })
        .from(dataErasureRequests) // allow-base-read: the run's own row
        .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'FAILED')));
      return row?.studentProfileId ?? null;
    });
  }

  private own(tenantId: string, requestId: string) {
    return and(eq(dataErasureRequests.tenantId, tenantId), eq(dataErasureRequests.id, requestId));
  }

  private async lockRun(tx: DrizzleDB, tenantId: string, requestId: string) {
    const [row] = await tx
      .select({
        studentProfileId: dataErasureRequests.studentProfileId,
        items: dataErasureRequests.eraseItems,
        report: dataErasureRequests.report,
        pendingFileIds: dataErasureRequests.pendingFileIds,
      })
      .from(dataErasureRequests) // allow-base-read: the row is locked until the step commits
      .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'IN_PROGRESS')))
      .for('update');
    return row ? { ...row, items: row.items ?? [], report: row.report ?? EMPTY_REPORT } : null;
  }

  private async subject(
    tx: DrizzleDB,
    tenantId: string,
    studentProfileId: string,
  ): Promise<ErasureSubject> {
    const [student] = await tx
      .select({ userId: studentProfiles.userId, membershipId: studentProfiles.membershipId })
      .from(studentProfiles) // allow-base-read: a student deleted since is erased too
      .where(and(eq(studentProfiles.tenantId, tenantId), eq(studentProfiles.id, studentProfileId)));
    if (!student) throw new Error('The student of the request was not found');
    return { tenantId, studentProfileId, ...student };
  }

  private inStep(tenantId: string, step: ErasureStep, work: (tx: DrizzleDB) => Promise<void>) {
    return step.as === 'admin'
      ? withAdmin(this.db, mkAdminCtx(ORIGIN), work)
      : this.asInstitute(tenantId, work);
  }

  private asInstitute<T>(tenantId: string, work: (tx: DrizzleDB) => Promise<T>): Promise<T> {
    return withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), work);
  }
}

/** Erased counts add up over steps and retries; what was kept is what the last run found. */
export function withOutcome(
  report: ErasureReport,
  key: ErasureRowKey,
  done: ErasureOutcome,
  first: boolean,
): ErasureReport {
  const before = report.items.find((item) => item.key === key);
  const kept = (first ? 0 : (before?.kept ?? 0)) + done.kept;
  const item: ErasureReportItem = {
    key,
    erased: (before?.erased ?? 0) + done.erased,
    kept,
    reason: kept > 0 ? (done.reason ?? before?.reason ?? null) : null,
  };
  return { ...report, items: [...report.items.filter((other) => other.key !== key), item] };
}

/** The finished report names every row of the catalog, in its order. */
export function withUnticked(
  report: ErasureReport,
  items: readonly ErasureRowKey[],
): ErasureReport {
  return {
    ...report,
    items: ERASURE_ROW_KEYS.map(
      (key) =>
        report.items.find((item) => item.key === key) ?? {
          key,
          erased: 0,
          kept: 0,
          reason: items.includes(key) ? null : ('SETUP' as const),
        },
    ),
  };
}
