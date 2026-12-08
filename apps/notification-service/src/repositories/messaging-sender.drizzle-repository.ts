import { Inject, Injectable } from '@nestjs/common';
import type { MessagingSenderStatus, NotificationChannel } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  messagingInboundEvents,
  messagingOptOuts,
  messagingSenderSecrets,
  messagingSenders,
  messagingSendersLive,
  mkAdminCtx,
  notificationDeliveries,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { MessagingSenderRepository } from './messaging-sender.repository.ts';
import { sameNumberSenderIds } from './same-number-senders.ts';
import type { MessagingSenderRecord, SenderSentCounts, SenderStateRecord } from './types.ts';

const ORIGIN = 'repository:messaging-sender';

const senderColumns = {
  id: messagingSendersLive.id,
  scope: messagingSendersLive.scope,
  tenantId: messagingSendersLive.tenantId,
  status: messagingSendersLive.status,
  providerNumberId: messagingSendersLive.providerNumberId,
  providerAccountId: messagingSendersLive.providerAccountId,
  dailyCap: messagingSendersLive.dailyCap,
  instituteDailyCap: messagingSendersLive.instituteDailyCap,
  providerDailyLimit: messagingSendersLive.providerDailyLimit,
  messagesPerSecond: messagingSendersLive.messagesPerSecond,
  accessTokenEncrypted: messagingSenderSecrets.accessTokenEncrypted,
};

@Injectable()
export class MessagingSenderDrizzleRepository extends MessagingSenderRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async resolveForAudience(
    tenantId: string | null,
    channel: NotificationChannel,
    provider: string,
  ): Promise<MessagingSenderRecord | null> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const own =
        tenantId === null
          ? undefined
          : and(
              eq(messagingSendersLive.scope, 'institute'),
              eq(messagingSendersLive.tenantId, tenantId),
            );
      const rows = await tx
        .select(senderColumns)
        .from(messagingSendersLive)
        .innerJoin(
          messagingSenderSecrets,
          eq(messagingSenderSecrets.senderId, messagingSendersLive.id),
        )
        .where(
          and(
            eq(messagingSendersLive.channel, channel),
            eq(messagingSendersLive.provider, provider),
            eq(messagingSendersLive.status, 'ACTIVE'),
            or(eq(messagingSendersLive.scope, 'platform'), own),
          ),
        );
      return rows.find((r) => r.scope === 'institute') ?? rows[0] ?? null;
    });
  }

  async findActivePlatform(
    channel: NotificationChannel,
    provider: string,
  ): Promise<MessagingSenderRecord | null> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select(senderColumns)
        .from(messagingSendersLive)
        .innerJoin(
          messagingSenderSecrets,
          eq(messagingSenderSecrets.senderId, messagingSendersLive.id),
        )
        .where(
          and(
            eq(messagingSendersLive.channel, channel),
            eq(messagingSendersLive.provider, provider),
            eq(messagingSendersLive.status, 'ACTIVE'),
            eq(messagingSendersLive.scope, 'platform'),
          ),
        )
        .limit(1);
      return row ?? null;
    });
  }

  async findByProviderNumber(
    provider: string,
    providerNumberId: string,
  ): Promise<MessagingSenderRecord | null> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select(senderColumns)
        .from(messagingSendersLive)
        .innerJoin(
          messagingSenderSecrets,
          eq(messagingSenderSecrets.senderId, messagingSendersLive.id),
        )
        .where(
          and(
            eq(messagingSendersLive.provider, provider),
            eq(messagingSendersLive.providerNumberId, providerNumberId),
          ),
        )
        .limit(1);
      return row ?? null;
    });
  }

  async isOptedOut(
    senderId: string,
    phone: string,
    options: { marketing: boolean },
  ): Promise<boolean> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      // The latest request of a scope decides: a later START lifts a STOP. A stop request can
      // arrive with the provider's user id and no phone. It still counts once any event of this
      // number has tied that user id to the phone.
      const userIdsOfPhone = tx
        .select({ providerUserId: messagingInboundEvents.providerUserId })
        .from(messagingInboundEvents)
        .where(
          and(
            inArray(messagingInboundEvents.senderId, sameNumberSenderIds(tx, senderId)),
            eq(messagingInboundEvents.recipientPhone, phone),
            isNotNull(messagingInboundEvents.providerUserId),
          ),
        );
      const latest = await tx
        .selectDistinctOn([messagingOptOuts.scope], { action: messagingOptOuts.action })
        .from(messagingOptOuts)
        .where(
          and(
            inArray(messagingOptOuts.senderId, sameNumberSenderIds(tx, senderId)),
            inArray(messagingOptOuts.scope, options.marketing ? ['ALL', 'MARKETING'] : ['ALL']),
            or(
              eq(messagingOptOuts.recipientPhone, phone),
              inArray(messagingOptOuts.providerUserId, userIdsOfPhone),
            ),
          ),
        )
        .orderBy(
          messagingOptOuts.scope,
          desc(messagingOptOuts.createdAt),
          desc(messagingOptOuts.id),
        );
      return latest.some(({ action }) => action === 'STOP');
    });
  }

  async countSentSince(
    senderId: string,
    since: Date,
    tenantId: string | null,
  ): Promise<SenderSentCounts> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const [row] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          forTenant: sql<number>`count(*) FILTER (WHERE ${notificationDeliveries.tenantId} = ${tenantId})::int`,
        })
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.senderId, senderId),
            eq(notificationDeliveries.status, 'SENT'),
            gte(notificationDeliveries.createdAt, since),
          ),
        );
      return { total: row?.total ?? 0, forTenant: row?.forTenant ?? 0 };
    });
  }

  async setStatusFrom(
    senderId: string,
    from: MessagingSenderStatus,
    to: MessagingSenderStatus,
  ): Promise<boolean> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const rows = await tx
        .update(messagingSenders)
        .set({
          status: to,
          updatedBy: SYSTEM_USER_ID,
          version: sql`${messagingSenders.version} + 1`,
        })
        .where(
          and(
            eq(messagingSenders.id, senderId),
            eq(messagingSenders.status, from),
            isNull(messagingSenders.deletedAt),
          ),
        )
        .returning({ id: messagingSenders.id });
      return rows.length > 0;
    });
  }

  async findForAccount(providerAccountId: string): Promise<MessagingSenderRecord | null> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const rows = await tx
        .select(senderColumns)
        .from(messagingSendersLive)
        .innerJoin(
          messagingSenderSecrets,
          eq(messagingSenderSecrets.senderId, messagingSendersLive.id),
        )
        .where(eq(messagingSendersLive.providerAccountId, providerAccountId))
        .orderBy(messagingSendersLive.createdAt);
      return rows.find((r) => r.status === 'ACTIVE') ?? rows[0] ?? null;
    });
  }

  async listAccounts(): Promise<string[]> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const rows = await tx
        .selectDistinct({ account: messagingSendersLive.providerAccountId })
        .from(messagingSendersLive)
        .where(isNotNull(messagingSendersLive.providerAccountId));
      return rows.flatMap((r) => (r.account === null ? [] : [r.account]));
    });
  }

  async listStates(): Promise<SenderStateRecord[]> {
    return withAdmin(this.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({
          id: messagingSendersLive.id,
          channel: messagingSendersLive.channel,
          provider: messagingSendersLive.provider,
          status: messagingSendersLive.status,
        })
        .from(messagingSendersLive),
    );
  }
}
