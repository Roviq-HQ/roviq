import { defineFieldHelp } from '@roviq/ui';

export const registerSenderHelp = defineFieldHelp('adminMonitoring.registerSender', {
  accessToken: {
    title: { en: 'Access token', hi: 'ऐक्सेस टोकन' },
    body: {
      en: "The WhatsApp provider's token for a system user, which lets Campilot send alerts and register templates. It is stored encrypted and never shown again.",
      hi: 'WhatsApp प्रोवाइडर के सिस्टम यूज़र का टोकन, जिससे Campilot अलर्ट भेजता है और टेम्पलेट रजिस्टर करता है। यह एन्क्रिप्ट करके सेव होता है और दोबारा नहीं दिखता।',
    },
    points: [
      {
        en: "Generate it in the provider's Business settings, under System users.",
        hi: 'इसे प्रोवाइडर की Business settings में, System users के नीचे बनाएँ।',
      },
      {
        en: 'Tick both whatsapp_business_messaging and whatsapp_business_management.',
        hi: 'whatsapp_business_messaging और whatsapp_business_management, दोनों पर टिक करें।',
      },
      {
        en: 'Choose a token that does not expire, or the sender stops when it does.',
        hi: 'ऐसा टोकन चुनें जो एक्सपायर न हो, वरना एक्सपायर होते ही सेंडर रुक जाएगा।',
      },
    ],
    avoid: {
      en: 'A temporary token from the API setup page. It expires within a day.',
      hi: 'API setup पेज का टेम्पररी टोकन। वह एक दिन में एक्सपायर हो जाता है।',
    },
  },
  providerNumberId: {
    title: { en: 'Phone number id', hi: 'फ़ोन नंबर आईडी' },
    body: {
      en: "The provider's id of the number you want to send from. The provider did not say which accounts this token is for, so Campilot asks which account this number belongs to and lists that account's numbers.",
      hi: 'जिस नंबर से भेजना है, प्रोवाइडर में उसकी आईडी। प्रोवाइडर ने नहीं बताया कि यह टोकन किन अकाउंट के लिए है, इसलिए Campilot पूछता है कि यह नंबर किस अकाउंट का है और उसी अकाउंट के नंबर दिखाता है।',
    },
    points: [
      {
        en: "Open the provider's app dashboard, then WhatsApp, then API setup; the phone number id is shown beside the number.",
        hi: 'प्रोवाइडर का ऐप डैशबोर्ड खोलें, फिर WhatsApp, फिर API setup; फ़ोन नंबर आईडी नंबर के पास दिखती है।',
      },
      { en: 'Digits only, about 15 of them.', hi: 'सिर्फ़ अंक, लगभग 15।' },
    ],
    avoid: {
      en: 'The phone number itself, the business id or the app id.',
      hi: 'फ़ोन नंबर, बिज़नेस आईडी या ऐप आईडी।',
    },
  },
  providerAccountId: {
    title: { en: 'WhatsApp Business account id', hi: 'WhatsApp Business अकाउंट आईडी' },
    body: {
      en: 'The id of the WhatsApp Business account that holds the number. Use it when you do not have the phone number id: Campilot lists the numbers of this account.',
      hi: 'उस WhatsApp Business अकाउंट की आईडी जिसमें नंबर है। जब फ़ोन नंबर आईडी न हो तब इसे इस्तेमाल करें: Campilot इसी अकाउंट के नंबर दिखाता है।',
    },
    points: [
      {
        en: 'Open WhatsApp Manager; the id is shown beside the account name.',
        hi: 'WhatsApp Manager खोलें; आईडी अकाउंट के नाम के पास दिखती है।',
      },
      { en: 'Digits only.', hi: 'सिर्फ़ अंक।' },
    ],
    avoid: {
      en: 'The business id or the app id. They look alike but are not WhatsApp accounts.',
      hi: 'बिज़नेस आईडी या ऐप आईडी। ये मिलती-जुलती दिखती हैं, पर WhatsApp अकाउंट नहीं हैं।',
    },
  },
  instituteDailyCap: {
    title: { en: 'Share one institute may use', hi: 'एक संस्थान कितना इस्तेमाल करे' },
    body: {
      en: "How many of this sender's messages in 24 hours one institute may use, so one busy institute cannot use up the whole limit.",
      hi: '24 घंटे में इस सेंडर के कितने मैसेज एक संस्थान इस्तेमाल कर सकता है, ताकि एक व्यस्त संस्थान पूरी लिमिट ख़त्म न कर दे।',
    },
    points: [
      {
        en: "Only for the platform's sender; an institute's own sender has no share.",
        hi: 'सिर्फ़ प्लेटफ़ॉर्म के सेंडर के लिए; संस्थान के अपने सेंडर पर यह नहीं होता।',
      },
      {
        en: 'Leave it empty to let any institute use the whole limit.',
        hi: 'खाली छोड़ें तो कोई भी संस्थान पूरी लिमिट इस्तेमाल कर सकता है।',
      },
    ],
  },
});
