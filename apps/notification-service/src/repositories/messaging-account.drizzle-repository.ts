import { Inject, Injectable } from '@nestjs/common';
import { MessagingSenderStatus } from '@roviq/common-types';
import {
  DRIZZLE_DB,
  type DrizzleDB,
  messagingAccountEvents,
  messagingSenders,
  mkAdminCtx,
  SYSTEM_USER_ID,
  withAdmin,
} from '@roviq/database';
import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { AccountEvent } from '../delivery/whatsapp/account-events';
import {
  type AccountAlertCount,
  type AccountEventDecision,
  type AccountEventResult,
  type AccountSenderState,
  MessagingAccountRepository,
} from './messaging-account.repository';

const ORIGIN = 'repository:messaging-account';

@Injectable()
export class MessagingAccountDrizzleRepository extends MessagingAccountRepository {
  constructor(@Inject(DRIZZLE_DB) private readonly db: DrizzleDB) {
    super();
  }

  async record(
    event: AccountEvent,
    decide: (senders: readonly AccountSenderState[]) => AccountEventDecision,
  ): Promise<AccountEventResult> {
    return withAdmin<AccountEventResult>(this.db, mkAdminCtx(ORIGIN), async (tx) => {
      const senders = await this.lockSenders(tx, event);
      if (senders.length === 0) return { kind: 'unknown_account' };
      const { alert, blockIds } = decide(senders);
      const concerned = senders.filter((sender) => sender.concerned);
      // Kept with the event, so a late older event about the same number is recognised.
      const aboutSender = event.number != null ? (concerned[0]?.id ?? null) : null;
      const stored = await tx
        .insert(messagingAccountEvents)
        .values({
          providerAccountId: event.providerAccountId,
          field: event.field,
          kind: event.kind,
          eventKey: event.eventKey,
          alert,
          detail: { ...event.detail, ...(aboutSender === null ? {} : { senderId: aboutSender }) },
          occurredAt: event.occurredAt,
        })
        .onConflictDoNothing()
        .returning({ id: messagingAccountEvents.id });
      if (stored.length === 0) return { kind: 'duplicate' };

      const limitChanged = (await this.isOutdated(tx, event, aboutSender))
        ? []
        : await this.applyReadings(tx, event, concerned);
      if (blockIds.length > 0) {
        await tx
          .update(messagingSenders)
          .set({
            status: MessagingSenderStatus.BLOCKED,
            updatedBy: SYSTEM_USER_ID,
            version: sql`${messagingSenders.version} + 1`,
          })
          .where(inArray(messagingSenders.id, blockIds));
      }
      return {
        kind: 'recorded',
        alert,
        blocked: senders
          .filter(({ id }) => blockIds.includes(id))
          .map(({ id, provider }) => ({ id, provider })),
        limitChanged,
      };
    });
  }

  async countAlertsSince(since: Date): Promise<AccountAlertCount[]> {
    const e = messagingAccountEvents;
    const rows = await withAdmin(this.db, mkAdminCtx(ORIGIN), (tx) =>
      tx
        .select({ alert: e.alert, count: count() })
        .from(e)
        .where(and(isNotNull(e.alert), gte(e.receivedAt, since)))
        .groupBy(e.alert),
    );
    return rows.flatMap((row) =>
      row.alert === null ? [] : [{ alert: row.alert, count: row.count }],
    );
  }

  /** The account's live senders in id order, locked until the commit. */
  private async lockSenders(tx: DrizzleDB, event: AccountEvent): Promise<AccountSenderState[]> {
    const rows = await tx
      .select({
        id: messagingSenders.id,
        scope: messagingSenders.scope,
        status: messagingSenders.status,
        provider: messagingSenders.provider,
        displayNumber: messagingSenders.displayNumber,
        dailyCap: messagingSenders.dailyCap,
        providerDailyLimit: messagingSenders.providerDailyLimit,
      })
      .from(messagingSenders) // allow-base-read: a row lock needs the table, not the view
      .where(
        and(
          eq(messagingSenders.providerAccountId, event.providerAccountId),
          isNull(messagingSenders.deletedAt),
        ),
      )
      .orderBy(asc(messagingSenders.id))
      .for('update');
    return rows.map(({ displayNumber, ...sender }) => ({
      ...sender,
      concerned: event.number === undefined || displayNumber.replace(/\D/g, '') === event.number,
    }));
  }

  /** The provider repeats events for days: a newer one of the same kind wins. */
  private async isOutdated(
    tx: DrizzleDB,
    event: AccountEvent,
    senderId: string | null,
  ): Promise<boolean> {
    if (event.occurredAt === null) return false;
    const e = messagingAccountEvents;
    const [newer] = await tx
      .select({ id: e.id })
      .from(e)
      .where(
        and(
          eq(e.providerAccountId, event.providerAccountId),
          eq(e.field, event.field),
          gt(e.occurredAt, event.occurredAt),
          senderId === null ? undefined : sql`${e.detail} ->> 'senderId' = ${senderId}`,
        ),
      )
      .limit(1);
    return newer !== undefined;
  }

  private async applyReadings(
    tx: DrizzleDB,
    event: AccountEvent,
    concerned: readonly AccountSenderState[],
  ): Promise<string[]> {
    const { quality, dailyLimit } = event;
    if (concerned.length === 0 || (quality === undefined && dailyLimit === undefined)) return [];
    await tx
      .update(messagingSenders)
      .set({
        ...(quality === undefined ? {} : { qualityRating: quality }),
        ...(dailyLimit === undefined ? {} : { providerDailyLimit: dailyLimit }),
        updatedBy: SYSTEM_USER_ID,
        version: sql`${messagingSenders.version} + 1`,
      })
      .where(
        inArray(
          messagingSenders.id,
          concerned.map(({ id }) => id),
        ),
      );
    return dailyLimit === undefined
      ? []
      : concerned.filter((s) => s.providerDailyLimit !== dailyLimit).map(({ id }) => id);
  }
}
