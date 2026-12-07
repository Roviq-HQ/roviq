import { defineFieldHelp } from '@roviq/ui';

export const studentRollNumberHelp = defineFieldHelp('students.rollNumber', {
  rollNumber: {
    title: { en: 'Roll number', hi: 'रोल नंबर' },
    hint: {
      en: 'Unique in the section for this academic year.',
      hi: 'इस एकेडमिक ईयर में सेक्शन के अंदर यूनिक।',
    },
    body: {
      en: "The student's number in the section for this academic year. Exam lists, report cards and certificates show it.",
      hi: 'इस एकेडमिक ईयर में सेक्शन के अंदर स्टूडेंट का नंबर। एग्ज़ाम लिस्ट, रिपोर्ट कार्ड और सर्टिफिकेट पर यही दिखता है।',
    },
    points: [
      {
        en: 'No two students of the same section have the same number in a year. Other sections and other years may use it.',
        hi: 'एक साल में एक सेक्शन के दो स्टूडेंट का नंबर एक नहीं हो सकता। दूसरे सेक्शन और दूसरे साल में वही नंबर चल सकता है।',
      },
      {
        en: 'A student who moves to another section or class loses the number. They get the next number of the new section if its students have numbers.',
        hi: 'जो स्टूडेंट दूसरे सेक्शन या क्लास में जाता है, उसका नंबर हट जाता है। नए सेक्शन के स्टूडेंट के नंबर हों तो उसे वहाँ का अगला नंबर मिलता है।',
      },
      {
        en: 'To number a whole section again, use "Give roll numbers" on the students list with the class and section chosen.',
        hi: 'पूरे सेक्शन को फिर से नंबर देने के लिए स्टूडेंट लिस्ट में क्लास और सेक्शन चुनकर "रोल नंबर दें" दबाएँ।',
      },
    ],
    example: { en: '12, or 12A', hi: '12, या 12A' },
  },
});
