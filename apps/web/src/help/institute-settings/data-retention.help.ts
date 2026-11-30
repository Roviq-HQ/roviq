import { defineFieldHelp } from '@roviq/ui';

export const dataRetentionHelp = defineFieldHelp('instituteSettings.dataRetention', {
  closedEnquiryMonths: {
    title: { en: 'Erase closed enquiries', hi: 'बंद पूछताछ मिटाना' },
    body: {
      en: 'How many months after an enquiry was lost or dropped its personal details are erased.',
      hi: 'पूछताछ “खोया” या “छोड़ा” होने के कितने महीने बाद उसकी पर्सनल जानकारी मिटे।',
    },
    points: [
      {
        en: 'The months count from the day the enquiry was closed. Opening it again starts over.',
        hi: 'महीने पूछताछ बंद होने के दिन से गिने जाते हैं। दोबारा खोलने पर गिनती नए सिरे से होती है।',
      },
      {
        en: 'An enquiry whose application is still open, or led to an admission, is kept.',
        hi: 'जिस पूछताछ का ऐप्लिकेशन अभी खुला है या जिससे एडमिशन हुआ, वह रहती है।',
      },
    ],
  },
  nonAdmittedApplicationDays: {
    title: { en: 'Erase applications without admission', hi: 'बिना एडमिशन वाले ऐप्लिकेशन मिटाना' },
    body: {
      en: 'How many days after an application was rejected, withdrawn or expired its form and documents are erased.',
      hi: 'ऐप्लिकेशन “रिजेक्टेड”, “वापस लिया” या “समाप्त” होने के कितने दिन बाद उसका फ़ॉर्म और डॉक्यूमेंट मिटें।',
    },
    points: [
      {
        en: 'The enquiry the application came from is erased with it, once nobody has changed it for the same number of days and it has no follow-up date from today on.',
        hi: 'जिस पूछताछ से ऐप्लिकेशन बना, वह भी साथ मिटती है, जब उसे उतने ही दिन किसी ने न बदला हो और आज या आगे की कोई फ़ॉलो-अप तारीख न हो।',
      },
      {
        en: 'An application linked to a student is never erased here.',
        hi: 'स्टूडेंट से जुड़ा ऐप्लिकेशन यहाँ कभी नहीं मिटता।',
      },
    ],
  },
});
