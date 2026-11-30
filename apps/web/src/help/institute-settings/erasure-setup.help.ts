import { defineFieldHelp } from '@roviq/ui';

export const erasureSetupHelp = defineFieldHelp('instituteSettings.erasureSetup', {
  columns: {
    title: { en: 'What is erased, and when', hi: 'क्या और कब इरेज़ होगा' },
    body: {
      en: 'For each kind of data, whether an approved request erases it.',
      hi: 'हर तरह के डेटा के लिए: रिक्वेस्ट अप्रूव होने पर वह इरेज़ हो या नहीं।',
    },
    points: [
      {
        en: 'Which column counts depends on the student on the day of approval. A suspended student counts as enrolled.',
        hi: 'कौन सा कॉलम लागू होगा, यह अप्रूव होने के दिन के स्टूडेंट स्टेटस से तय होता है। सस्पेंड स्टूडेंट पढ़ने वाला माना जाता है।',
      },
      {
        en: 'A request keeps what was fixed when it was approved. Changing the setup later does not change it.',
        hi: 'अप्रूव होते समय जो तय हुआ, वही इरेज़ होता है। बाद में सेटअप बदलने से वह नहीं बदलता।',
      },
      {
        en: "Of the guardians, only the one the request came from is covered. On a written request that names no guardian, no guardian's details are erased.",
        hi: 'गार्जियन में से सिर्फ़ उनकी जानकारी इरेज़ होती है जिनकी रिक्वेस्ट है। लिखित रिक्वेस्ट में किसी गार्जियन का नाम न हो, तो किसी गार्जियन की जानकारी इरेज़ नहीं होती।',
      },
      {
        en: 'What is erased cannot be brought back.',
        hi: 'इरेज़ किया हुआ डेटा वापस नहीं आता।',
      },
    ],
  },
});
