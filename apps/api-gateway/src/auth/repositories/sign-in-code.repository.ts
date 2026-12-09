import type { SignedInUser } from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';

/** One account a sign-in code may open, with the institutes the person would land in. */
export interface SignInCodeAccount {
  userId: string;
  firstName: I18nContent | null;
  lastName: I18nContent | null;
  institutes: { name: I18nContent; roleName: I18nContent }[];
}

export abstract class SignInCodeRepository {
  /**
   * The accounts a code sent to this number may open: active, with an active membership in an
   * active institute, and carrying the number as its creator recorded it or as its owner
   * verified it. Ordered by user id; `null` when more than `max` accounts carry the number.
   */
  abstract findAccountsByPhone(
    phone: { countryCode: string; number: string },
    max: number,
  ): Promise<SignInCodeAccount[] | null>;

  /** The signed-in person's own mobile numbers, the primary one first. */
  abstract findOwnPhones(user: SignedInUser): Promise<{ countryCode: string; number: string }[]>;
}
