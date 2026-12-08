import { Injectable, Scope } from '@nestjs/common';
import type { PlatformContext } from '@roviq/common-types';
import DataLoader from 'dataloader';
import { AdminMessagingRepository } from './repositories/admin-messaging.repository.ts';
import type { MessagingAccountEventRecord } from './repositories/types.ts';

/** The event to show for a sender: one query for a list of senders. */
@Injectable({ scope: Scope.REQUEST })
export class AccountEventLoaders {
  private loader: DataLoader<string, MessagingAccountEventRecord | null> | null = null;

  constructor(private readonly repo: AdminMessagingRepository) {}

  latest(ctx: PlatformContext): DataLoader<string, MessagingAccountEventRecord | null> {
    this.loader ??= new DataLoader<string, MessagingAccountEventRecord | null>(
      async (senderIds) => {
        const rows = await this.repo.latestAccountEvents(ctx, [...new Set(senderIds)]);
        const bySender = new Map(rows.map((row) => [row.senderId, row]));
        return senderIds.map((id) => bySender.get(id) ?? null);
      },
      { cache: false },
    );
    return this.loader;
  }
}
