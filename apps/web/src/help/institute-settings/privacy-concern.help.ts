import { GRIEVANCE_RESPONSE_DAYS } from '@roviq/common-types';
import { defineFieldHelp } from '@roviq/ui';

export const privacyConcernHelp = defineFieldHelp('instituteSettings.privacyConcern', {
  category: {
    title: { en: 'What it is about', hi: 'किस बारे में है' },
    body: {
      en: 'Tells the institute what you are asking for. It changes nothing by itself: the institute reads your concern and answers it.',
      hi: 'इससे संस्थान को पता चलता है कि आप क्या चाहते हैं। इससे अपने आप कुछ नहीं बदलता: संस्थान आपकी शिकायत पढ़कर जवाब देता है।',
    },
    points: [
      {
        en: 'The answer is due within {days} days and appears on this page.',
        hi: 'जवाब {days} दिन के अंदर देना होता है और इसी पेज पर दिखता है।',
      },
      {
        en: 'The admin and the principal of the institute read and answer it.',
        hi: 'संस्थान के एडमिन और प्रिंसिपल इसे पढ़कर जवाब देते हैं।',
      },
      {
        en: 'What you send cannot be edited or deleted.',
        hi: 'भेजने के बाद इसे बदला या हटाया नहीं जा सकता।',
      },
    ],
    values: { days: GRIEVANCE_RESPONSE_DAYS },
  },
});
