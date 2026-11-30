import { defineFieldHelp } from '@roviq/ui';

export const studentIdentifierHelp = defineFieldHelp('students.identifier', {
  number: {
    title: { en: 'Identity number', hi: 'आईडी नंबर' },
    body: {
      en: "A number from the student's document, such as Aadhaar or APAAR.",
      hi: 'स्टूडेंट के डॉक्यूमेंट का नंबर, जैसे आधार या APAAR।',
    },
    points: [
      {
        en: 'Aadhaar and PAN are stored encrypted. After saving, only the last four characters are shown, also to you.',
        hi: 'आधार और PAN एन्क्रिप्ट होकर सेव होते हैं। सेव करने के बाद सिर्फ़ आख़िरी चार अंक या अक्षर दिखते हैं, आपको भी।',
      },
      {
        en: 'Aadhaar and PAN are shown only to roles that may see them. The other numbers are shown in full to everyone who can open the student, the student and linked guardians included.',
        hi: 'आधार और PAN सिर्फ़ उन्हीं रोल को दिखते हैं जिन्हें इसकी परमिशन है। बाकी नंबर पूरे दिखते हैं, हर उस व्यक्ति को जो स्टूडेंट का पेज खोल सकता है, स्टूडेंट और लिंक किए गए गार्जियन को भी।',
      },
      {
        en: 'To correct a number, type the whole number again.',
        hi: 'नंबर सुधारना हो तो पूरा नंबर दोबारा टाइप करें।',
      },
    ],
  },
});
