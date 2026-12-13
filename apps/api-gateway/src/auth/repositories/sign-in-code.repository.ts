import type { SignedInUser } from '@roviq/common-types';
import type { I18nContent } from '@roviq/database';

/** One account a sign-in code may open, with the institutes the person would land in. */
export interface SignInCodeAccount {
  userId: string;
  firstName: I18nContent | null;
  lastName: I18nContent | null;
  institutes: { name: I18nContent; roleName: I18nContent }[];
}

/** An account as read for a code; `verifiedEmail` never leaves the gateway in an answer. */
export interface SignInCodeAccountRecord extends SignInCodeAccount {
  /** The account's e-mail when its owner proved they read it; null otherwise. */
  verifiedEmail: string | null;
}

/** The signed-in person's primary mobile number. */
export interface OwnPhoneRecord {
  countryCode: string;
  number: string;
  isVerified: boolean;
}

/** What `saveOwnVerifiedPhone` did. */
export type SaveOwnPhoneResult =
  | { kind: 'saved'; phone: OwnPhoneRecord }
  /** Another account holds the number verified: a verified number has one owner. */
  | { kind: 'verified_elsewhere' };

export abstract class SignInCodeRepository {
  /**
   * The accounts a code sent to this number may open: active, with an active membership in an
   * active institute, and carrying the number as its creator recorded it or as its owner
   * verified it. Ordered by user id; `null` when more than `max` accounts carry the number.
   */
  abstract findAccountsByPhone(
    phone: { countryCode: string; number: string },
    max: number,
  ): Promise<SignInCodeAccountRecord[] | null>;

  /** The signed-in person's own mobile numbers, the primary one first. */
  abstract findOwnPhones(user: SignedInUser): Promise<{ countryCode: string; number: string }[]>;

  /** The signed-in person's primary number; null when there is none. */
  abstract findOwnPrimaryPhone(user: SignedInUser): Promise<OwnPhoneRecord | null>;

  /**
   * Makes `phone` the person's primary number, verified, in one transaction: their primary row
   * gets the number, or a new primary row is added. Only the platform role may set the flag
   * (trigger `phone_numbers_guard_verified`), so the write runs as that role, keyed by the
   * token's user. The row records the person as its writer.
   */
  abstract saveOwnVerifiedPhone(
    user: SignedInUser,
    phone: { countryCode: string; number: string },
  ): Promise<SaveOwnPhoneResult>;
}
