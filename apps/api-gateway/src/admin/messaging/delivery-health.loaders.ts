import { Injectable, Scope } from '@nestjs/common';
import type { PlatformContext } from '@roviq/common-types';
import DataLoader from 'dataloader';
import { AdminMessagingRepository } from './repositories/admin-messaging.repository.ts';
import type { MessagingDeliveryHealthRecord } from './repositories/types.ts';

/** Whether each sender's messages arrive (#689): one set of queries for a list of senders. */
@Injectable({ scope: Scope.REQUEST })
export class DeliveryHealthLoaders {
  private loader: DataLoader<string, MessagingDeliveryHealthRecord> | null = null;

  constructor(private readonly repo: AdminMessagingRepository) {}

  of(ctx: PlatformContext): DataLoader<string, MessagingDeliveryHealthRecord> {
    this.loader ??= new DataLoader<string, MessagingDeliveryHealthRecord>(
      async (senderIds) => {
        const rows = await this.repo.deliveryHealth(ctx, [...new Set(senderIds)], new Date());
        const bySender = new Map(rows.map((row) => [row.senderId, row]));
        return senderIds.map(
          (senderId) =>
            bySender.get(senderId) ?? {
              senderId,
              unconfirmedLast24h: 0,
              lastFailureCode: null,
              lastFailureAt: null,
              canaryChecks: [],
            },
        );
      },
      { cache: false },
    );
    return this.loader;
  }
}
