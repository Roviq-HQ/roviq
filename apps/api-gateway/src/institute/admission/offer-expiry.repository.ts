import { AdmissionApplicationStatus } from '@roviq/common-types';
import {
  admissionApplications,
  admissionApplicationsLive,
  type DrizzleDB,
  mkAdminCtx,
  mkInstituteCtx,
  SYSTEM_USER_ID,
  withAdmin,
  withTenant,
} from '@roviq/database';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';

const ORIGIN = 'workflow:offer-expiry';

/** Queries of the offer expiry job. Built by the worker; no request reaches it. */
export class OfferExpiryRepository {
  constructor(private readonly db: DrizzleDB) {}

  /** Institutes with an open offer past its deadline. Reads across institutes; ids only. */
  async tenantsWithOverdueOffers(now: Date): Promise<string[]> {
    const rows = await withAdmin(this.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .selectDistinct({ tenantId: admissionApplicationsLive.tenantId })
        .from(admissionApplicationsLive)
        .where(
          and(
            eq(admissionApplicationsLive.status, AdmissionApplicationStatus.OFFER_MADE),
            lt(admissionApplicationsLive.offerExpiresAt, now),
          ),
        ),
    );
    return rows.map((row) => row.tenantId);
  }

  /** Expires the institute's overdue offers and returns their ids; row security keeps it to them. */
  async expireOverdue(tenantId: string, now: Date): Promise<string[]> {
    const rows = await withTenant(this.db, mkInstituteCtx(tenantId, ORIGIN), (tx) =>
      tx
        .update(admissionApplications)
        .set({
          status: AdmissionApplicationStatus.EXPIRED,
          updatedBy: SYSTEM_USER_ID,
          version: sql`${admissionApplications.version} + 1`,
        })
        .where(
          and(
            eq(admissionApplications.status, AdmissionApplicationStatus.OFFER_MADE),
            lt(admissionApplications.offerExpiresAt, now),
            isNull(admissionApplications.deletedAt),
          ),
        )
        .returning({ id: admissionApplications.id }),
    );
    return rows.map((row) => row.id);
  }
}
