import type { ResellerMembershipWithResellerAndRole } from './types.ts';

export abstract class ResellerMembershipRepository {
  abstract findByUserId(userId: string): Promise<ResellerMembershipWithResellerAndRole[]>;
  abstract findByUserAndReseller(
    userId: string,
    resellerId: string,
  ): Promise<ResellerMembershipWithResellerAndRole | null>;
}
