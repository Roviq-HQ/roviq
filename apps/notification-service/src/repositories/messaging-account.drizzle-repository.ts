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
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { AccountEvent } from '../delivery/whatsapp/account-events.ts';
import {
  type AccountAlertCount,
  type AccountEventDecision,
  type AccountEventResult,
  type AccountSenderState,
  MessagingAccountRepository,
} from './messaging-account.repository.ts';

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
      const aboutNumber = event.about !== undefined;
      const stored = await tx
        .insert(messagingAccountEvents)
        .values({
          providerAccountId: event.providerAccountId,
          aboutNumber,
          senderId: aboutNumber ? (concerned[0]?.id ?? null) : null,
          field: event.field,
          kind: event.kind,
          eventKey: event.eventKey,
          alert,
          // `reads` tells a late event what a newer one wrote.
          detail: { ...event.detail, ...(concerned.length === 0 ? {} : readsOf(event)) },
          occurredAt: event.occurredAt,
          receivedAt: event.receivedAt,
        })
        .onConflictDoNothing()
        .returning({ id: messagingAccountEvents.id });
      if (stored.length === 0) {
        const blocked = event.blocks
          ? senders.filter(({ status }) => status === MessagingSenderStatus.BLOCKED)
          : [];
        return {
          kind: 'duplicate',
          blocked: blocked.map(({ id, provider }) => ({ id, provider })),
        };
      }

      const limitChanged = await this.applyReadings(tx, event, concerned);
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

  /** The account's live senders in id order, locked until the commit; a send may still refer to them. */
  private async lockSenders(tx: DrizzleDB, event: AccountEvent): Promise<AccountSenderState[]> {
    const rows = await tx
      .select({
        id: messagingSenders.id,
        scope: messagingSenders.scope,
        status: messagingSenders.status,
        provider: messagingSenders.provider,
        displayNumber: messagingSenders.displayNumber,
        providerNumberId: messagingSenders.providerNumberId,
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
      .for('no key update');
    const limit = await this.newerReadings(tx, event, 'limit');
    const quality = await this.newerReadings(tx, event, 'quality');
    return rows.map(({ displayNumber, providerNumberId, ...sender }) => ({
      ...sender,
      concerned: isAbout(event.about, displayNumber, providerNumberId),
      limitOutdated: limit.has(null) || limit.has(sender.id),
      qualityOutdated: quality.has(null) || quality.has(sender.id),
    }));
  }

  /** The senders a newer event wrote `reading` of; null stands for the whole account. */
  private async newerReadings(
    tx: DrizzleDB,
    event: AccountEvent,
    reading: Reading,
  ): Promise<Set<string | null>> {
    if (!readsOf(event).reads?.includes(reading)) return new Set();
    const e = messagingAccountEvents;
    const at = event.occurredAt ?? event.receivedAt;
    const rows = await tx
      .select({ senderId: e.senderId })
      .from(e)
      .where(
        and(
          eq(e.providerAccountId, event.providerAccountId),
          sql`COALESCE(${e.occurredAt}, ${e.receivedAt}) > ${at.toISOString()}::timestamptz`,
          sql`${e.detail} @> ${JSON.stringify({ reads: [reading] })}::jsonb`,
        ),
      );
    return new Set(rows.map(({ senderId }) => senderId));
  }

  private async applyReadings(
    tx: DrizzleDB,
    event: AccountEvent,
    concerned: readonly AccountSenderState[],
  ): Promise<string[]> {
    const { quality, dailyLimit } = event;
    const limitChanged: string[] = [];
    for (const sender of concerned) {
      const writesLimit = dailyLimit !== undefined && !sender.limitOutdated;
      const writesQuality = quality !== undefined && !sender.qualityOutdated;
      if (!writesLimit && !writesQuality) continue;
      await tx
        .update(messagingSenders)
        .set({
          ...(writesQuality ? { qualityRating: quality } : {}),
          ...(writesLimit ? { providerDailyLimit: dailyLimit } : {}),
          updatedBy: SYSTEM_USER_ID,
          version: sql`${messagingSenders.version} + 1`,
        })
        .where(eq(messagingSenders.id, sender.id));
      if (writesLimit && sender.providerDailyLimit !== dailyLimit) limitChanged.push(sender.id);
    }
    return limitChanged;
  }
}

function isAbout(
  about: AccountEvent['about'],
  displayNumber: string,
  providerNumberId: string,
): boolean {
  if (about === undefined) return true;
  if (about === null) return false;
  return 'digits' in about
    ? displayNumber.replace(/\D/g, '') === about.digits
    : providerNumberId === about.providerNumberId;
}

type Reading = 'limit' | 'quality';

/** The readings an event carries, as its row keeps them. */
function readsOf(event: AccountEvent): { reads?: Reading[] } {
  const reads: Reading[] = [];
  if (event.dailyLimit !== undefined) reads.push('limit');
  if (event.quality !== undefined) reads.push('quality');
  return reads.length > 0 ? { reads } : {};
}
