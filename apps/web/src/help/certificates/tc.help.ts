import { defineFieldHelp } from '@roviq/ui';

export const tcHelp = defineFieldHelp('certificates.tc', {
  requestAcademicYear: {
    title: { en: 'Academic year', hi: 'एकेडमिक ईयर' },
    body: {
      en: 'The session this transfer certificate is filed under.',
      hi: 'वह सेशन जिसके तहत यह TC दर्ज होता है।',
    },
    points: [
      {
        en: 'The TC register export of a session lists the TCs filed under it.',
        hi: 'किसी सेशन के TC रजिस्टर एक्सपोर्ट में उसी सेशन के TC आते हैं।',
      },
      {
        en: 'It does not change what the TC says.',
        hi: 'इससे TC पर लिखी बातें नहीं बदलतीं।',
      },
      {
        en: 'The class printed is the last class the student studied.',
        hi: 'TC पर वह क्लास छपती है जिसमें स्टूडेंट ने आखिरी बार पढ़ाई की।',
      },
    ],
  },
  requestReason: {
    title: { en: 'Reason for leaving', hi: 'संस्थान छोड़ने का कारण' },
    body: {
      en: 'Printed on the TC as the reason for leaving, which the next institute reads.',
      hi: 'TC पर संस्थान छोड़ने के कारण के रूप में छपता है, जिसे अगला संस्थान पढ़ता है।',
    },
    points: [
      {
        en: 'It is also shown in the TC list and the TC register export.',
        hi: 'यह TC लिस्ट और TC रजिस्टर एक्सपोर्ट में भी दिखता है।',
      },
      {
        en: 'Keep it factual and neutral.',
        hi: 'सीधी और सही बात लिखें, किसी पर टिप्पणी न करें।',
      },
    ],
    example: {
      en: 'Parents have moved to Pune for a job transfer.',
      hi: 'पेरेंट्स नौकरी के ट्रांसफ़र की वजह से पुणे चले गए हैं।',
    },
  },
  rejectReason: {
    title: { en: 'Reason for rejection', hi: 'रिजेक्ट करने का कारण' },
    body: {
      en: 'Rejecting cancels this request.',
      hi: 'रिजेक्ट करने पर यह रिक्वेस्ट रद्द हो जाती है।',
    },
    points: [
      {
        en: 'The student stays enrolled and a new request can be made.',
        hi: 'स्टूडेंट का एडमिशन बना रहता है और नई रिक्वेस्ट की जा सकती है।',
      },
      {
        en: "The reason is shown on this TC's page, so say exactly what has to be fixed first.",
        hi: 'कारण इस TC के पेज पर दिखता है, इसलिए साफ़ लिखें कि पहले क्या ठीक करना है।',
      },
    ],
    example: {
      en: 'Library book not returned (LIB-2891).',
      hi: 'लाइब्रेरी की किताब वापस नहीं की गई (LIB-2891)।',
    },
  },
  duplicateReason: {
    title: { en: 'Reason for duplicate', hi: 'डुप्लिकेट का कारण' },
    body: {
      en: 'Why a second copy is needed.',
      hi: 'दूसरी कॉपी क्यों चाहिए।',
    },
    points: [
      {
        en: 'It is kept with the duplicate request and shown on its page and in the TC register export.',
        hi: 'यह डुप्लिकेट रिक्वेस्ट के साथ रखा जाता है और उसके पेज व TC रजिस्टर एक्सपोर्ट में दिखता है।',
      },
      {
        en: "The duplicate prints the original's details with a DUPLICATE watermark.",
        hi: 'डुप्लिकेट पर असली TC की जानकारी DUPLICATE वॉटरमार्क के साथ छपती है।',
      },
      {
        en: "Its serial is the original's with -D added.",
        hi: 'उसका सीरियल असली सीरियल के आगे -D जोड़कर बनता है।',
      },
    ],
    example: {
      en: 'Original TC lost; FIR 048291 filed on 14 March 2025.',
      hi: 'असली TC खो गया; 14 मार्च 2025 को FIR 048291 दर्ज की गई।',
    },
  },
  clearanceNote: {
    title: { en: 'Clearance note', hi: 'क्लीयरेंस नोट' },
    body: {
      en: "Your department's word on this request, kept with your name and the time.",
      hi: 'इस रिक्वेस्ट पर आपके डिपार्टमेंट की बात, आपके नाम और समय के साथ रखी जाती है।',
    },
    points: [
      {
        en: 'For a hold, say exactly what the student must return or pay, so the office can tell the parents.',
        hi: 'होल्ड के लिए साफ़ लिखें कि स्टूडेंट को क्या लौटाना या जमा करना है, ताकि ऑफ़िस पेरेंट्स को बता सके।',
      },
      {
        en: 'A hold can be cleared later by your department, or by the principal with a reason.',
        hi: 'होल्ड बाद में आपका डिपार्टमेंट क्लीयर कर सकता है, या प्रिंसिपल कारण लिखकर।',
      },
      {
        en: 'Campilot does not check fees or books itself: this decision is the record.',
        hi: 'Campilot फ़ीस या किताबें खुद नहीं जाँचता: यही फ़ैसला रिकॉर्ड है।',
      },
    ],
    example: {
      en: 'Two library books not returned: LIB-2891, LIB-3044.',
      hi: 'लाइब्रेरी की दो किताबें वापस नहीं हुईं: LIB-2891, LIB-3044।',
    },
  },
  overrideReason: {
    title: { en: 'Reason for clearing as principal', hi: 'प्रिंसिपल के रूप में क्लीयर करने का कारण' },
    body: {
      en: "Why the principal clears this department's entry in its place.",
      hi: 'प्रिंसिपल इस डिपार्टमेंट की जगह क्यों क्लीयर कर रहे हैं।',
    },
    points: [
      {
        en: 'Unpaid fees never stop a TC; the institute recovers them separately.',
        hi: 'बकाया फ़ीस से TC कभी नहीं रुकता; संस्थान उसे अलग से वसूल करता है।',
      },
      {
        en: 'The reason is kept on the request and shown on its page.',
        hi: 'कारण रिक्वेस्ट के साथ रखा जाता है और उसके पेज पर दिखता है।',
      },
      {
        en: 'The department can no longer change an entry cleared this way.',
        hi: 'इस तरह क्लीयर हुई एंट्री डिपार्टमेंट फिर नहीं बदल सकता।',
      },
      {
        en: 'When the accounts entry is cleared this way, the TC prints "As per institute records" for fees paid.',
        hi: 'जब अकाउंट्स इस तरह क्लीयर होता है, तो TC पर फ़ीस जमा के आगे "As per institute records" छपता है।',
      },
    ],
    example: {
      en: 'Family moving after a job loss; dues waived by the managing committee on 2 December.',
      hi: 'नौकरी जाने के बाद परिवार शिफ़्ट हो रहा है; मैनेजिंग कमेटी ने 2 दिसंबर को बकाया माफ़ किया।',
    },
  },
});
