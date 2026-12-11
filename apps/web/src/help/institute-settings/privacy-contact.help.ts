import { defineFieldHelp } from '@roviq/ui';

export const privacyContactHelp = defineFieldHelp('instituteSettings.privacyContact', {
  name: {
    title: { en: 'Contact for personal data', hi: 'पर्सनल डेटा के लिए संपर्क' },
    body: {
      en: 'The person families ask about personal data. Every member of the institute sees the name, the e-mail and the phone number.',
      hi: 'परिवार पर्सनल डेटा के बारे में इन्हीं से पूछते हैं। नाम, ईमेल और फ़ोन नंबर संस्थान के हर सदस्य को दिखते हैं।',
    },
    points: [
      {
        en: 'It only shows whom to contact. Concerns raised in Campilot are answered by the admin or the principal.',
        hi: 'यह सिर्फ़ बताता है कि किससे संपर्क करें। Campilot में दर्ज शिकायतों का जवाब एडमिन या प्रिंसिपल देते हैं।',
      },
    ],
  },
});
