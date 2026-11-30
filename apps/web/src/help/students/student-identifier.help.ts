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
        en: 'Aadhaar and PAN are shown only to roles that may see them. The other numbers are shown in full to staff who can read the whole record of the student, to the student and to linked guardians. The nurse and the receptionist do not see them.',
        hi: 'आधार और PAN सिर्फ़ उन्हीं रोल को दिखते हैं जिन्हें इसकी परमिशन है। बाकी नंबर पूरे दिखते हैं: उस स्टाफ़ को जो स्टूडेंट का पूरा रिकॉर्ड देख सकता है, ख़ुद स्टूडेंट को और लिंक किए गए गार्जियन को। नर्स और रिसेप्शनिस्ट को ये नहीं दिखते।',
      },
      {
        en: 'Type an Aadhaar or PAN number only as that type. Anywhere else it is refused.',
        hi: 'आधार या PAN नंबर सिर्फ़ उसी टाइप में डालें। किसी और जगह यह सेव नहीं होगा।',
      },
      {
        en: 'To correct a number, type the whole number again.',
        hi: 'नंबर सुधारना हो तो पूरा नंबर दोबारा टाइप करें।',
      },
    ],
  },
});
