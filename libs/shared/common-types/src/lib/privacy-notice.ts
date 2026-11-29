/** Languages a privacy notice is published in. English is required in every version. */
export const PRIVACY_NOTICE_LANGUAGE_VALUES = ['en', 'hi'] as const;

export type PrivacyNoticeLanguage = (typeof PRIVACY_NOTICE_LANGUAGE_VALUES)[number];

export const PRIVACY_NOTICE_MIN_LENGTH = 200;
/** Two texts of this length in a three-byte script stay under the gateway's request limit. */
export const PRIVACY_NOTICE_MAX_LENGTH = 15_000;

/** Why a notice text cannot be published, or null when it can. Expects normalised text. */
export function privacyNoticeTextProblem(
  content: string,
): 'TOO_SHORT' | 'TOO_LONG' | 'CONTROL_CHARACTERS' | null {
  if (content.length < PRIVACY_NOTICE_MIN_LENGTH) return 'TOO_SHORT';
  if (content.length > PRIVACY_NOTICE_MAX_LENGTH) return 'TOO_LONG';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(content)) return 'CONTROL_CHARACTERS';
  return null;
}

/** The text as it is stored: one kind of line break and no outer white space. */
export function normalizePrivacyNoticeText(content: string): string {
  return content.replace(/\r\n?/g, '\n').trim();
}
