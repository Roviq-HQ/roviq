/** What a person typed into the sign-in field: a Roviq ID, an email or a mobile number. */
export interface SignInIdentifier {
  /** Failure-counter key: every way of typing one mobile number gives the same key. */
  key: string;
  /** Set when the text is an Indian mobile number. */
  phone: { countryCode: string; number: string } | null;
  /** True when the text may be an email address. */
  mayBeEmail: boolean;
}

/** Accounts tried for one mobile number. Each costs a password hash, so the number is small. */
export const MAX_PHONE_SIGN_IN_CANDIDATES = 5;

const INDIAN_MOBILE = /^(?:\+91|91|0)?([6-9]\d{9})$/;

export function parseSignInIdentifier(raw: string): SignInIdentifier {
  const text = raw.trim();
  const match = INDIAN_MOBILE.exec(text.replace(/[\s()-]/g, ''));
  if (match) {
    const number = match[1];
    return { key: `+91${number}`, phone: { countryCode: '+91', number }, mayBeEmail: false };
  }
  return { key: text.toLowerCase(), phone: null, mayBeEmail: text.includes('@') };
}
