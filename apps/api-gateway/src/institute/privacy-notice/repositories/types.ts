import type { PrivacyNoticeLanguage } from '@roviq/common-types';

export interface PrivacyNoticeText {
  language: PrivacyNoticeLanguage;
  content: string;
}

export interface ActivePrivacyNoticeRecord {
  version: number;
  publishedAt: Date;
  texts: { id: string; language: string; content: string }[];
}

export interface PrivacyNoticeVersionRecord {
  version: number;
  isActive: boolean;
  publishedAt: Date | null;
  languages: string[];
  consentCount: number;
  guardianCount: number;
}
