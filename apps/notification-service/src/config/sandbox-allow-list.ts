import { z } from 'zod';

const PHONE = /^\+[1-9]\d{7,14}$/;
const EMAIL = z.email();

export const SANDBOX_ALLOWED_PHONES_ERROR =
  'SANDBOX_ALLOWED_PHONES — a comma-separated list of phone numbers with country code, e.g. +919800000000';
export const SANDBOX_ALLOWED_EMAILS_ERROR =
  'SANDBOX_ALLOWED_EMAILS — a comma-separated list of e-mail addresses';

function entries(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** Null when an entry is not a phone number with country code. Unset or empty: no number. */
export function parseAllowedPhones(value: string | undefined): string[] | null {
  const phones = entries(value);
  return phones.every((phone) => PHONE.test(phone)) ? phones : null;
}

/** Null when an entry is not an e-mail address. Unset or empty: no address. */
export function parseAllowedEmails(value: string | undefined): string[] | null {
  const emails = entries(value);
  return emails.every((email) => EMAIL.safeParse(email).success)
    ? emails.map((email) => email.toLowerCase())
    : null;
}

/** `+91 98000-00000` and `+919800000000` are one number. */
export function normalizePhone(phone: string): string {
  return phone.replace(/[\s()-]/g, '');
}

/**
 * The only addresses a test institute's messages may reach (`SANDBOX_ALLOWED_PHONES`,
 * `SANDBOX_ALLOWED_EMAILS`). Empty lists allow nothing.
 */
export class RecipientAllowList {
  private readonly phones: ReadonlySet<string>;
  private readonly emails: ReadonlySet<string>;

  constructor(phones: readonly string[], emails: readonly string[]) {
    this.phones = new Set(phones.map(normalizePhone));
    this.emails = new Set(emails.map((email) => email.trim().toLowerCase()));
  }

  /** Throws on a value the env validation would have refused. */
  static fromSettings(phones: string | undefined, emails: string | undefined): RecipientAllowList {
    const parsedPhones = parseAllowedPhones(phones);
    if (parsedPhones === null) throw new Error(SANDBOX_ALLOWED_PHONES_ERROR);
    const parsedEmails = parseAllowedEmails(emails);
    if (parsedEmails === null) throw new Error(SANDBOX_ALLOWED_EMAILS_ERROR);
    return new RecipientAllowList(parsedPhones, parsedEmails);
  }

  allowsPhone(phone: string): boolean {
    return this.phones.has(normalizePhone(phone));
  }

  allowsEmail(email: string): boolean {
    return this.emails.has(email.trim().toLowerCase());
  }
}
