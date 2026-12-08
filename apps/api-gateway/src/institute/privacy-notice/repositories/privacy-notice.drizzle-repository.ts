import { Inject, Injectable } from '@nestjs/common';
import type { InstituteContext } from '@roviq/common-types';
import {
  consentRecords,
  DRIZZLE_DB,
  type DrizzleDB,
  privacyNotices,
  privacyNoticesLive,
  withTenant,
} from '@roviq/database';
import { and, asc, desc, eq, max, sql } from 'drizzle-orm';
import { PrivacyNoticeRepository } from './privacy-notice.repository.ts';
import type {
  ActivePrivacyNoticeRecord,
  PrivacyNoticeText,
  PrivacyNoticeVersionRecord,
} from './types.ts';

@Injectable()
export class PrivacyNoticeDrizzleRepository extends PrivacyNoticeRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async findActive(ctx: InstituteContext): Promise<ActivePrivacyNoticeRecord | null> {
    const rows = await withTenant(this.db, ctx, (tx) =>
      tx
        .select({
          id: privacyNoticesLive.id,
          version: privacyNoticesLive.noticeVersion,
          language: privacyNoticesLive.language,
          content: privacyNoticesLive.content,
          publishedAt: privacyNoticesLive.publishedAt,
        })
        .from(privacyNoticesLive)
        .where(
          and(eq(privacyNoticesLive.tenantId, ctx.tenantId), eq(privacyNoticesLive.isActive, true)),
        )
        .orderBy(desc(privacyNoticesLive.noticeVersion), asc(privacyNoticesLive.language)),
    );
    const first = rows[0];
    // `chk_privacy_notice_published`: an active notice has a publish time.
    if (!first?.publishedAt) return null;
    return {
      version: first.version,
      publishedAt: first.publishedAt,
      texts: rows
        .filter((row) => row.version === first.version)
        .map(({ id, language, content }) => ({ id, language, content })),
    };
  }

  async listVersions(ctx: InstituteContext): Promise<PrivacyNoticeVersionRecord[]> {
    return withTenant(this.db, ctx, (tx) =>
      tx
        .select({
          version: privacyNoticesLive.noticeVersion,
          isActive: sql<boolean>`bool_or(${privacyNoticesLive.isActive})`,
          publishedAt: max(privacyNoticesLive.publishedAt),
          languages: sql<
            string[]
          >`array_agg(DISTINCT ${privacyNoticesLive.language}::text ORDER BY ${privacyNoticesLive.language}::text)`,
          consentCount: sql<number>`count(${consentRecords.id})::int`,
          guardianCount: sql<number>`(count(DISTINCT ${consentRecords.guardianProfileId}) FILTER (WHERE ${consentRecords.isGranted}))::int`,
        })
        .from(privacyNoticesLive)
        .leftJoin(
          consentRecords,
          and(
            eq(consentRecords.privacyNoticeId, privacyNoticesLive.id),
            eq(consentRecords.tenantId, ctx.tenantId),
          ),
        )
        .where(eq(privacyNoticesLive.tenantId, ctx.tenantId))
        .groupBy(privacyNoticesLive.noticeVersion)
        .orderBy(desc(privacyNoticesLive.noticeVersion)),
    );
  }

  async publish(
    ctx: InstituteContext,
    texts: readonly PrivacyNoticeText[],
  ): Promise<ActivePrivacyNoticeRecord> {
    const { tenantId, userId } = ctx;
    return withTenant(this.db, ctx, async (tx) => {
      // Two publishes of one institute would both read the same highest version.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`privacy-notice:${tenantId}`}, 0))`,
      );
      const [highest] = await tx
        .select({ version: max(privacyNoticesLive.noticeVersion) })
        .from(privacyNoticesLive)
        .where(eq(privacyNoticesLive.tenantId, tenantId));
      const version = (highest?.version ?? 0) + 1;

      // The role may update these columns and `updated_at` only: a stored notice keeps its text.
      await tx
        .update(privacyNotices)
        .set({ isActive: false, updatedBy: userId, version: sql`${privacyNotices.version} + 1` })
        .where(and(eq(privacyNotices.tenantId, tenantId), eq(privacyNotices.isActive, true)));

      const publishedAt = new Date();
      const rows = await tx
        .insert(privacyNotices)
        .values(
          texts.map(({ language, content }) => ({
            tenantId,
            noticeVersion: version,
            language,
            content,
            isActive: true,
            publishedAt,
            createdBy: userId,
            updatedBy: userId,
          })),
        )
        .returning({
          id: privacyNotices.id,
          language: privacyNotices.language,
          content: privacyNotices.content,
        });
      return {
        version,
        publishedAt,
        texts: rows.sort((a, b) => a.language.localeCompare(b.language)),
      };
    });
  }
}
