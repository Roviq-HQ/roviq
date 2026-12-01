import { Injectable, Scope } from '@nestjs/common';
import type { PlatformContext } from '@roviq/common-types';
import DataLoader from 'dataloader';
import { AdminMessagingRepository } from './repositories/admin-messaging.repository';
import type { MessagingAccountEventRecord } from './repositories/types';

/** The newest event per provider account: one query for a list of senders. */
@Injectable({ scope: Scope.REQUEST })
export class AccountEventLoaders {
  private loader: DataLoader<string, MessagingAccountEventRecord | null> | null = null;

  constructor(private readonly repo: AdminMessagingRepository) {}

  latest(ctx: PlatformContext): DataLoader<string, MessagingAccountEventRecord | null> {
    this.loader ??= new DataLoader<string, MessagingAccountEventRecord | null>(
      async (accounts) => {
        const rows = await this.repo.latestAccountEvents(ctx, [...new Set(accounts)]);
        const byAccount = new Map(rows.map((row) => [row.providerAccountId, row]));
        return accounts.map((account) => byAccount.get(account) ?? null);
      },
      { cache: false },
    );
    return this.loader;
  }
}
