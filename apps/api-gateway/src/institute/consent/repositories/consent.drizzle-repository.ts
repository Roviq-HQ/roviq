import { Inject, Injectable } from '@nestjs/common';
import type { ConsentPurpose, ConsentVerificationMethod } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  guardianProfilesLive,
  mkInstituteCtx,
  privacyNoticesLive,
  studentGuardianLinksLive,
  withTenant,
} from '@roviq/database';
import { and, eq, type SQL, sql } from 'drizzle-orm';
import { ConsentRepository } from './consent.repository.ts';
import type {
  ConsentGrantData,
  ConsentRecordRow,
  ConsentWriteData,
  LatestConsentRow,
} from './types.ts';

/** What the INSERT returns; `execute` gives timestamps as text. */
type InsertedConsentRow = {
  id: string;
  purpose: ConsentPurpose;
  is_granted: boolean;
  granted_at: string | null;
  withdrawn_at: string | null;
  verification_method: ConsentVerificationMethod | null;
  privacy_notice_id: string;
  created_at: string;
};

@Injectable()
export class ConsentDrizzleRepository extends ConsentRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findGuardianProfileId(tenantId: string, membershipId: string): Promise<string | null> {
    const rows = await withTenant(
      this.db,
      mkInstituteCtx(tenantId, 'service:consent'),
      async (tx) => {
        return tx
          .select({ id: guardianProfilesLive.id })
          .from(guardianProfilesLive)
          .where(eq(guardianProfilesLive.membershipId, membershipId))
          .limit(1);
      },
    );
    return rows[0]?.id ?? null;
  }

  async isGuardianLinkedToStudent(
    tenantId: string,
    guardianProfileId: string,
    studentProfileId: string,
  ): Promise<boolean> {
    const links = await withTenant(
      this.db,
      mkInstituteCtx(tenantId, 'service:consent'),
      async (tx) => {
        return tx
          .select({ id: studentGuardianLinksLive.id })
          .from(studentGuardianLinksLive)
          .where(
            sql`${studentGuardianLinksLive.guardianProfileId} = ${guardianProfileId}
            AND ${studentGuardianLinksLive.studentProfileId} = ${studentProfileId}
            AND ${studentGuardianLinksLive.accessRevokedAt} IS NULL`,
          )
          .limit(1);
      },
    );
    return links.length > 0;
  }

  async insertGrant(data: ConsentGrantData): Promise<ConsentRecordRow | null> {
    return this.insertUnderNotice({
      data,
      isGranted: true,
      verificationMethod: data.verificationMethod,
      noticeWhere: sql`n.id = ${data.privacyNoticeId}::uuid AND n.is_active`,
    });
  }

  async insertWithdrawal(data: ConsentWriteData): Promise<ConsentRecordRow | null> {
    return this.insertUnderNotice({
      data,
      isGranted: false,
      verificationMethod: null,
      noticeWhere: sql`n.id = COALESCE(
        (SELECT c.privacy_notice_id FROM consent_records c
          JOIN privacy_notices_live g ON g.id = c.privacy_notice_id AND g.tenant_id = c.tenant_id
          WHERE c.tenant_id = ${data.tenantId}::uuid
            AND c.guardian_profile_id = ${data.guardianProfileId}::uuid
            AND c.student_profile_id = ${data.studentProfileId}::uuid
            AND c.purpose = ${data.purpose}
            AND c.is_granted
          ORDER BY c.created_at DESC, c.id DESC
          LIMIT 1),
        (SELECT a.id FROM privacy_notices_live a
          WHERE a.tenant_id = ${data.tenantId}::uuid
          ORDER BY a.is_active DESC, a.notice_version DESC, (a.language = 'en') DESC
          LIMIT 1)
      )`,
    });
  }

  /**
   * Check and write are one statement: a grant that starts after a publish committed cannot name
   * the retired notice. One already running may still store it, the notice the guardian was shown.
   * No matching notice: no row.
   */
  private async insertUnderNotice(params: {
    data: ConsentWriteData;
    isGranted: boolean;
    verificationMethod: ConsentGrantData['verificationMethod'];
    noticeWhere: SQL;
  }): Promise<ConsentRecordRow | null> {
    const { data, isGranted, verificationMethod, noticeWhere } = params;
    const at = new Date().toISOString();
    const result = await withTenant(
      this.db,
      mkInstituteCtx(data.tenantId, 'service:consent'),
      (tx) =>
        tx.execute<InsertedConsentRow>(sql`
          INSERT INTO consent_records (
            tenant_id, guardian_profile_id, student_profile_id, purpose, is_granted,
            granted_at, withdrawn_at, verification_method, ip_address, user_agent,
            privacy_notice_id
          )
          SELECT
            n.tenant_id, ${data.guardianProfileId}::uuid, ${data.studentProfileId}::uuid,
            ${data.purpose}, ${isGranted}::boolean,
            ${isGranted ? at : null}::timestamptz, ${isGranted ? null : at}::timestamptz,
            ${verificationMethod}, ${data.ipAddress}::inet, ${data.userAgent},
            n.id
          FROM privacy_notices_live n
          WHERE n.tenant_id = ${data.tenantId}::uuid AND ${noticeWhere}
          RETURNING id, purpose, is_granted, granted_at, withdrawn_at, verification_method,
            privacy_notice_id, created_at
        `),
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      purpose: row.purpose,
      isGranted: row.is_granted,
      grantedAt: row.granted_at === null ? null : new Date(row.granted_at),
      withdrawnAt: row.withdrawn_at === null ? null : new Date(row.withdrawn_at),
      verificationMethod: row.verification_method,
      privacyNoticeId: row.privacy_notice_id,
      createdAt: new Date(row.created_at),
    };
  }

  async hasActivePrivacyNotice(tenantId: string): Promise<boolean> {
    const rows = await withTenant(
      this.db,
      mkInstituteCtx(tenantId, 'service:consent'),
      async (tx) => {
        return tx
          .select({ id: privacyNoticesLive.id })
          .from(privacyNoticesLive)
          .where(
            and(eq(privacyNoticesLive.tenantId, tenantId), eq(privacyNoticesLive.isActive, true)),
          )
          .limit(1);
      },
    );
    return rows.length > 0;
  }

  async latestForStudent(tenantId: string, studentProfileId: string): Promise<LatestConsentRow[]> {
    const record = await withTenant(
      this.db,
      mkInstituteCtx(tenantId, 'service:consent'),
      async (tx) => {
        return tx.execute<LatestConsentRow>(
          sql`SELECT DISTINCT ON (purpose)
            student_profile_id,
            purpose,
            is_granted,
            created_at
          FROM consent_records
          WHERE student_profile_id = ${studentProfileId}
          ORDER BY purpose, created_at DESC`,
        );
      },
    );
    return record.rows;
  }

  async latestForGuardian(
    tenantId: string,
    guardianProfileId: string,
  ): Promise<LatestConsentRow[]> {
    const record = await withTenant(
      this.db,
      mkInstituteCtx(tenantId, 'service:consent'),
      async (tx) => {
        return tx.execute<LatestConsentRow>(
          // Only the students this guardian is linked to now, with access that stands.
          sql`SELECT DISTINCT ON (c.student_profile_id, c.purpose)
            c.student_profile_id,
            c.purpose,
            c.is_granted,
            c.created_at
          FROM consent_records c
          WHERE c.guardian_profile_id = ${guardianProfileId}
            AND EXISTS (
              SELECT 1 FROM student_guardian_links_live l
              WHERE l.guardian_profile_id = c.guardian_profile_id
                AND l.student_profile_id = c.student_profile_id
                AND l.access_revoked_at IS NULL
            )
          ORDER BY c.student_profile_id, c.purpose, c.created_at DESC`,
        );
      },
    );
    return record.rows;
  }
}
