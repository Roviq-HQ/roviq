import type { ClaimedUsageLevel, Recipient, SenderUsageDetails, SenderUsageQuery } from './types';

export abstract class SenderUsageRepository {
  /**
   * Counts the sender's messages since `since`, and for the platform's sender the institute's
   * part, and records every level reached on `day`. Returns the highest level of each limit
   * when this call recorded it; a level recorded before is not returned again.
   */
  abstract claimReachedLevels(query: SenderUsageQuery): Promise<ClaimedUsageLevel[]>;

  /** The active platform users whose role may manage messaging senders. */
  abstract findManagers(): Promise<Recipient[]>;

  /** The number and the names an alert shows; null when the sender or institute is gone. */
  abstract findDetails(
    senderId: string,
    instituteId: string | null,
  ): Promise<SenderUsageDetails | null>;
}
