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

/** A mobile number of the signed-in person's own account. */
export interface OwnPhoneRecord {
  id: string;
  countryCode: string;
  number: string;
  isPrimary: boolean;
  isVerified: boolean;
}

/** What `markOwnPhoneVerified` found. */
export type MarkPhoneVerifiedResult =
  | { kind: 'verified'; phone: OwnPhoneRecord }
  /** The row is gone, not the person's, or no longer carries the number the code went to. */
  | { kind: 'changed' }
  | { kind: 'already_verified' }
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

  /** The signed-in person's own numbers that are not deleted, the primary one first. */
  abstract listOwnPhones(user: SignedInUser): Promise<OwnPhoneRecord[]>;

  /** One number of the signed-in person's own account; null for any other row or a deleted one. */
  abstract findOwnPhone(user: SignedInUser, phoneNumberId: string): Promise<OwnPhoneRecord | null>;

  /**
   * Marks the person's own number verified, when the row still carries `phone`. Only the
   * platform role may set the flag (trigger `phone_numbers_guard_verified`).
   */
  abstract markOwnPhoneVerified(
    user: SignedInUser,
    phoneNumberId: string,
    phone: { countryCode: string; number: string },
  ): Promise<MarkPhoneVerifiedResult>;
}
