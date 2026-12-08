import type {
  ReachedUsageLevel,
  Recipient,
  SenderUsageDetails,
  SenderUsageQuery,
  UsageLevelRef,
} from './types.ts';

export abstract class SenderUsageRepository {
  /**
   * The highest level reached on each limit that is above everything recorded for the day: the
   * sender's own limit, and on the platform's sender the share of each named institute. Reads
   * only, and gives up after a short statement timeout.
   */
  abstract findNewlyReached(query: SenderUsageQuery): Promise<ReachedUsageLevel[]>;

  /**
   * Records a level and the lower ones it covers; what is recorded already stays. Returns
   * false when a higher level of the same limit and day is recorded: the alert is out of date.
   */
  abstract recordLevel(level: UsageLevelRef): Promise<boolean>;

  /** The active platform users whose role may manage messaging senders. */
  abstract findManagers(): Promise<Recipient[]>;

  /** The number and the names an alert shows; null when the sender or institute is gone. */
  abstract findDetails(
    senderId: string,
    instituteId: string | null,
  ): Promise<SenderUsageDetails | null>;
}
