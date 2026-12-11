import { PRIVACY_NOTICE_MAX_LENGTH, PRIVACY_NOTICE_MIN_LENGTH } from '@roviq/common-types';
import { defineFieldHelp } from '@roviq/ui';

export const privacyNoticeHelp = defineFieldHelp('instituteSettings.privacyNotice', {
  english: {
    title: { en: 'English text', hi: 'अंग्रेज़ी टेक्स्ट' },
    body: {
      en: 'The notice a guardian reads before giving a consent. Every member of the institute can open it.',
      hi: 'अभिभावक सहमति देने से पहले यही नोटिस पढ़ते हैं। संस्थान का हर सदस्य इसे खोल सकता है।',
    },
    points: [
      {
        en: 'It is saved with each consent, so the record shows which text the guardian read.',
        hi: 'यह हर सहमति के साथ सेव होता है, ताकि पता रहे कि अभिभावक ने क्या पढ़कर सहमति दी।',
      },
      {
        en: 'A published text cannot be edited. Publish another version to change it.',
        hi: 'पब्लिश हुआ टेक्स्ट बदला नहीं जा सकता। बदलने के लिए नया वर्ज़न पब्लिश करें।',
      },
      {
        en: 'Plain text only, {min} to {max} characters. Line breaks are kept.',
        hi: 'सिर्फ़ सादा टेक्स्ट, {min} से {max} अक्षर। लाइनें वैसी ही रहती हैं।',
      },
    ],
    values: { min: PRIVACY_NOTICE_MIN_LENGTH, max: PRIVACY_NOTICE_MAX_LENGTH },
  },
  hindi: {
    title: { en: 'Hindi text', hi: 'हिंदी टेक्स्ट' },
    body: {
      en: 'The same notice for people who use Campilot in Hindi.',
      hi: 'वही नोटिस, उन लोगों के लिए जो Campilot हिंदी में चलाते हैं।',
    },
    points: [
      {
        en: 'It is published together with the English text, under the same version number.',
        hi: 'यह अंग्रेज़ी टेक्स्ट के साथ, उसी वर्ज़न नंबर पर पब्लिश होता है।',
      },
      {
        en: 'Leave it empty to show the English text to everyone.',
        hi: 'खाली छोड़ने पर सबको अंग्रेज़ी टेक्स्ट दिखेगा।',
      },
    ],
  },
});
