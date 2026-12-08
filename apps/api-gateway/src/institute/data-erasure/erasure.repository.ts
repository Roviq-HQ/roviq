import type { ErasureReport, ErasureRowKey } from '@roviq/common-types';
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
import { lockPersonMemberships } from '../../auth/membership-lifecycle.ts';
import {
  ERASERS,
  type ErasureStep,
  type ErasureSubject,
  guardianWhoAsked,
  otherRoleHere,
} from './erasers.ts';
import { EMPTY_REPORT, withOutcome, withUnticked } from './erasure-report.ts';

const ORIGIN = 'workflow:data-erasure';

/** A file left `pending_file_ids`: removed, gone already, or kept because a record uses it. */
export type ErasedFileFate = 'removed' | 'missing' | 'kept';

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
   * it detached. A second run finds nothing left and adds nothing. `assertOn` is asked before
   * every step: switching execution off stops a run that has begun.
   */
  async erase(
    tenantId: string,
    requestId: string,
    key: ErasureRowKey,
    assertOn: () => void,
  ): Promise<void> {
    for (const [index, step] of ERASERS[key].entries()) {
      assertOn();
      await this.inStep(tenantId, step, async (tx) => {
        const run = await this.lockRun(tx, tenantId, requestId);
        // Only what was fixed at approval, and only while the run is on.
        if (!run?.items.includes(key)) throw new Error(`${key} is not part of this run`);
        const done = await step.run(tx, await this.subject(tx, { tenantId, ...run }));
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

  async fileDone(
    tenantId: string,
    requestId: string,
    fileId: string,
    fate: ErasedFileFate,
  ): Promise<void> {
    await this.asInstitute(tenantId, async (tx) => {
      const run = await this.lockRun(tx, tenantId, requestId);
      if (!run?.pendingFileIds.includes(fileId)) return;
      await tx
        .update(dataErasureRequests)
        .set({
          pendingFileIds: run.pendingFileIds.filter((id) => id !== fileId),
          report: {
            ...run.report,
            filesRemoved: run.report.filesRemoved + (fate === 'removed' ? 1 : 0),
            filesKept: run.report.filesKept + (fate === 'kept' ? 1 : 0),
          },
          updatedBy: SYSTEM_USER_ID,
        })
        .where(and(this.own(tenantId, requestId), eq(dataErasureRequests.status, 'IN_PROGRESS')));
    });
  }

  /** Completes the run; the database refuses it while a file is left. */
  async complete(tenantId: string, requestId: string): Promise<void> {
    await this.asInstitute(tenantId, async (tx) => {
      const run = await this.lockRun(tx, tenantId, requestId);
      if (!run) return;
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
    });
  }

  /** The stored result of a completed request; null for any other. */
  async result(
    tenantId: string,
    requestId: string,
  ): Promise<{ studentProfileId: string; report: ErasureReport } | null> {
    return this.asInstitute(tenantId, async (tx) => {
      const [row] = await tx
        .select({
          studentProfileId: dataErasureRequests.studentProfileId,
          report: dataErasureRequests.report,
        })
        .from(dataErasureRequests) // allow-base-read: the run's own row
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
        requestedByMembershipId: dataErasureRequests.requestedByMembershipId,
        guardianProfileId: dataErasureRequests.guardianProfileId,
        channel: dataErasureRequests.channel,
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
    run: Parameters<typeof guardianWhoAsked>[1] & { studentProfileId: string },
  ): Promise<ErasureSubject> {
    const { tenantId, studentProfileId } = run;
    const [student] = await tx
      .select({ userId: studentProfiles.userId, membershipId: studentProfiles.membershipId })
      .from(studentProfiles) // allow-base-read: a student deleted since is erased too
      .where(and(eq(studentProfiles.tenantId, tenantId), eq(studentProfiles.id, studentProfileId)));
    if (!student) throw new Error('The student of the request was not found');
    const guardianProfileId = await guardianWhoAsked(tx, run);
    // From here to the commit nobody gives the person another membership, and none is given back.
    await lockPersonMemberships(tx, student.userId);
    const sharedHere = await otherRoleHere(tx, { tenantId, ...student });
    return { tenantId, studentProfileId, guardianProfileId, ...student, sharedHere };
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
