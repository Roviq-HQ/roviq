import type { PrivacyNoticeLanguage } from '@roviq/common-types';

/** Headings only: what each section says is the institute's own text. */
export const STARTER_OUTLINE: Record<PrivacyNoticeLanguage, string> = {
  en: [
    'What we collect',
    'Why we collect it',
    'Who sees it',
    'How long we keep it',
    'Your rights',
    'Whom to contact',
  ].join('\n\n'),
  hi: [
    'हम क्या जानकारी लेते हैं',
    'क्यों लेते हैं',
    'कौन देखता है',
    'कितने समय तक रखते हैं',
    'आपके अधिकार',
    'किससे संपर्क करें',
  ].join('\n\n'),
};
