import type { NotificationChannel } from '@roviq/common-types';

export interface SkippedCount {
  channel: NotificationChannel;
  reason: string;
  count: number;
}

/** WhatsApp messages of one sender and template category the provider took and never reported on. */
export interface UnconfirmedCount {
  senderId: string;
  /** The template category of the rows; null for a row sent without a template. */
  category: string | null;
  count: number;
}

export interface UnconfirmedWindow {
  /** Rows created before this are left out. */
  since: Date;
  /** An authentication template's row is unconfirmed when created at or before this. */
  authenticationBefore: Date;
  /** Every other row is unconfirmed when created at or before this. */
  otherBefore: Date;
}

/** Counts of delivery rows for the gauges; read as the platform role, with no caller. */
export abstract class DeliveryStatsRepository {
  /** SKIPPED rows written since `since`, per channel and skip reason. */
  abstract countSkippedSince(since: Date): Promise<SkippedCount[]>;

  /**
   * WhatsApp `SENT` rows with a provider message id and no later `DELIVERED`, `READ` or `FAILED`
   * row of the same sender and message, per sender and template category.
   */
  abstract countUnconfirmedWhatsApp(window: UnconfirmedWindow): Promise<UnconfirmedCount[]>;
}
