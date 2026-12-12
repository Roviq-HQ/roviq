import { Inject, Injectable } from '@nestjs/common';
import { MessageTemplateCategory, NotificationDeliveryStatus } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  mkAdminCtx,
  notificationDeliveries,
  withAdmin,
} from '@roviq/database';
import {
  and,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  DeliveryStatsRepository,
  type SkippedCount,
  type UnconfirmedCount,
  type UnconfirmedWindow,
} from './delivery-stats.repository.ts';

const ORIGIN = 'repository:delivery-stats';

@Injectable()
export class DeliveryStatsDrizzleRepository extends DeliveryStatsRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async countSkippedSince(since: Date): Promise<SkippedCount[]> {
    const d = notificationDeliveries;
    const rows = await withAdmin(this.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({ channel: d.channel, reason: d.skipReason, count: count() })
        .from(d)
        .where(and(eq(d.status, NotificationDeliveryStatus.SKIPPED), gte(d.createdAt, since)))
        .groupBy(d.channel, d.skipReason),
    );
    // A SKIPPED row always has a reason (chk_notification_deliveries_outcome).
    return rows.flatMap((r) =>
      r.reason === null ? [] : [{ channel: r.channel, reason: r.reason, count: r.count }],
    );
  }

  async countUnconfirmedWhatsApp(window: UnconfirmedWindow): Promise<UnconfirmedCount[]> {
    // Both sides aliased: a correlated subquery over one table must name its tables.
    const sent = alias(notificationDeliveries, 'sent');
    const later = alias(notificationDeliveries, 'later');
    const rows = await withAdmin(this.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({ senderId: sent.senderId, category: sent.templateCategory, count: count() })
        .from(sent)
        .where(
          and(
            eq(sent.channel, 'WHATSAPP'),
            eq(sent.status, NotificationDeliveryStatus.SENT),
            isNotNull(sent.senderId),
            isNotNull(sent.providerMessageId),
            gte(sent.createdAt, window.since),
            or(
              and(
                eq(sent.templateCategory, MessageTemplateCategory.AUTHENTICATION),
                lte(sent.createdAt, window.authenticationBefore),
              ),
              and(
                or(
                  isNull(sent.templateCategory),
                  ne(sent.templateCategory, MessageTemplateCategory.AUTHENTICATION),
                ),
                lte(sent.createdAt, window.otherBefore),
              ),
            ),
            notExists(
              tx
                .select({ one: sql`1` })
                .from(later)
                .where(
                  and(
                    eq(later.senderId, sent.senderId),
                    eq(later.providerMessageId, sent.providerMessageId),
                    inArray(later.status, [
                      NotificationDeliveryStatus.DELIVERED,
                      NotificationDeliveryStatus.READ,
                      NotificationDeliveryStatus.FAILED,
                    ]),
                  ),
                ),
            ),
          ),
        )
        .groupBy(sent.senderId, sent.templateCategory),
    );
    return rows.flatMap((r) =>
      r.senderId === null ? [] : [{ senderId: r.senderId, category: r.category, count: r.count }],
    );
  }
}
