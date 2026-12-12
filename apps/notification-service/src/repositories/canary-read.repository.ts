import type { NotificationChannel } from '@roviq/common-types';

export interface CanarySuccessRecord {
  channel: NotificationChannel;
  sentAt: Date;
}

export interface CanaryDeliveredRecord {
  channel: NotificationChannel;
  /** The template category of the canary; null for a channel without templates. */
  category: string | null;
  deliveredAt: Date;
}

/** Reads the delivery canary's own rows (ROV-329). */
export abstract class CanaryReadRepository {
  /** The latest SENT `DELIVERY_CANARY` row of each channel; a channel never sent is absent. */
  abstract latestSentPerChannel(): Promise<CanarySuccessRecord[]>;

  /** The latest DELIVERED `DELIVERY_CANARY` row of each channel and template category (#689). */
  abstract latestDeliveredPerCategory(): Promise<CanaryDeliveredRecord[]>;
}
