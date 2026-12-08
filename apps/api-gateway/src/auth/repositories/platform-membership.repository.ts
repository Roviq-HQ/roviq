import type { PlatformMembershipWithRole } from './types.ts';

export abstract class PlatformMembershipRepository {
  abstract findByUserId(userId: string): Promise<PlatformMembershipWithRole | null>;
}
