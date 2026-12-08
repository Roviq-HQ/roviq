import type { Recipient, SubscriptionDetails, UserIdRecord } from './types.ts';

export abstract class BillingReadRepository {
  abstract findSubscriptionDetails(subscriptionId: string): Promise<SubscriptionDetails | null>;
  abstract findPlatformAdminUser(): Promise<UserIdRecord | null>;
  /** The institute's active members with the institute admin role, oldest membership first. */
  abstract findInstituteAdmins(instituteId: string): Promise<Recipient[]>;
}
