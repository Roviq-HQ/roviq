import { describe, expect, it } from 'vitest';
import {
  normalizePrivacyNoticeText,
  PRIVACY_NOTICE_MAX_LENGTH,
  PRIVACY_NOTICE_MIN_LENGTH,
  privacyNoticeTextProblem,
} from '../privacy-notice.ts';

describe('privacyNoticeTextProblem', () => {
  it('should accept the shortest and the longest text, with line breaks and tabs', () => {
    expect(privacyNoticeTextProblem('x'.repeat(PRIVACY_NOTICE_MIN_LENGTH))).toBeNull();
    expect(privacyNoticeTextProblem('x'.repeat(PRIVACY_NOTICE_MAX_LENGTH))).toBeNull();
    expect(privacyNoticeTextProblem(`a\tb\n${'x'.repeat(300)}`)).toBeNull();
  });

  it('should name what is wrong with a text', () => {
    expect(privacyNoticeTextProblem('x'.repeat(PRIVACY_NOTICE_MIN_LENGTH - 1))).toBe('TOO_SHORT');
    expect(privacyNoticeTextProblem('x'.repeat(PRIVACY_NOTICE_MAX_LENGTH + 1))).toBe('TOO_LONG');
    expect(privacyNoticeTextProblem(`\u0000${'x'.repeat(300)}`)).toBe('CONTROL_CHARACTERS');
  });
});

describe('normalizePrivacyNoticeText', () => {
  it('should keep one kind of line break and no outer white space', () => {
    expect(normalizePrivacyNoticeText('  a\r\nb\rc\n ')).toBe('a\nb\nc');
  });
});
