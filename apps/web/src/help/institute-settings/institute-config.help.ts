import type { AttendanceType, TcClearanceDepartment } from '@roviq/common-types';
import { defineFieldHelp, helpOptions } from '@roviq/ui';

export const instituteConfigHelp = defineFieldHelp('instituteSettings.config', {
  attendanceType: {
    title: { en: 'Attendance type', hi: 'अटेंडेंस का टाइप' },
    body: {
      en: 'How your institute records attendance: once a day, or once per period.',
      hi: 'आपका संस्थान अटेंडेंस कैसे लेता है: दिन में एक बार, या हर पीरियड में।',
    },
    points: [
      {
        en: 'It is saved with your settings and shown to the platform team.',
        hi: 'यह आपकी सेटिंग्स के साथ सेव होता है और प्लेटफ़ॉर्म टीम को दिखता है।',
      },
      {
        en: 'The attendance screens work the same way for either choice.',
        hi: 'अटेंडेंस की स्क्रीन दोनों चुनावों में एक जैसी चलती हैं।',
      },
    ],
    options: helpOptions<AttendanceType>({
      DAILY: { en: 'One mark per student per day.', hi: 'हर स्टूडेंट की दिन में एक अटेंडेंस।' },
      LECTURE_WISE: {
        en: 'One mark per student per period.',
        hi: 'हर स्टूडेंट की हर पीरियड में एक अटेंडेंस।',
      },
    }),
  },
  shifts: {
    title: { en: 'Shifts', hi: 'शिफ्ट' },
    body: {
      en: 'The shifts your institute runs, such as morning and afternoon, with their times.',
      hi: 'आपके संस्थान की शिफ्ट, जैसे सुबह और दोपहर, उनके समय के साथ।',
    },
    points: [
      {
        en: 'They are saved with your settings and shown to the platform team.',
        hi: 'ये आपकी सेटिंग्स के साथ सेव होती हैं और प्लेटफ़ॉर्म टीम को दिखती हैं।',
      },
      {
        en: 'Timetables, attendance and fees do not use them.',
        hi: 'टाइमटेबल, अटेंडेंस और फ़ीस इनका इस्तेमाल नहीं करते।',
      },
    ],
  },
  gradingSystem: {
    title: { en: 'Grading system', hi: 'ग्रेडिंग सिस्टम' },
    body: {
      en: 'The grade bands recorded for your institute, shown here for reference.',
      hi: 'आपके संस्थान के लिए दर्ज ग्रेड बैंड, जो यहाँ सिर्फ़ देखने के लिए हैं।',
    },
    points: [
      {
        en: 'It cannot be changed on this page; contact support to change it.',
        hi: 'इस पेज पर इन्हें बदला नहीं जा सकता; बदलवाने के लिए सपोर्ट से बात करें।',
      },
      {
        en: 'No other screen reads it.',
        hi: 'कोई और स्क्रीन इन्हें नहीं पढ़ती।',
      },
    ],
  },
  optimalStrength: {
    title: { en: 'Optimal strength', hi: 'तय स्ट्रेंथ' },
    body: {
      en: 'The number of students a section is planned for.',
      hi: 'एक सेक्शन में जितने स्टूडेंट रखने की योजना है।',
    },
    points: [
      {
        en: "When adding, admitting, importing, enrolling, moving or reinstating a student brings a section up to it, the section's class teacher gets a notification (the academic coordinators, when the section has none).",
        hi: 'जब किसी स्टूडेंट को जोड़ने, एडमिशन देने, इम्पोर्ट करने, एनरोल करने, भेजने या दोबारा एनरोल करने से सेक्शन इस संख्या तक पहुँचता है, तो सेक्शन के क्लास टीचर को नोटिफ़िकेशन मिलता है (क्लास टीचर न हो तो एकेडमिक कोऑर्डिनेटर को)।',
      },
      {
        en: 'It is sent again only after the section drops below and fills up again.',
        hi: 'यह दोबारा तभी आता है जब सेक्शन इससे नीचे जाकर फिर भरता है।',
      },
      {
        en: 'The hard maximum is what limits a section.',
        hi: 'सेक्शन की सीमा अधिकतम सीमा से तय होती है।',
      },
    ],
  },
  hardMax: {
    title: { en: 'Hard maximum', hi: 'अधिकतम सीमा' },
    body: {
      en: 'When a section has this many students, one more joins it only with a written reason, and only if exemptions are allowed.',
      hi: 'जब किसी सेक्शन में इतने स्टूडेंट हो जाएँ, तो एक और स्टूडेंट सिर्फ़ लिखकर कारण देने पर जुड़ता है, और वह भी तभी जब छूट की इजाज़त हो।',
    },
    points: [
      {
        en: "This applies to adding a student, enrolling one, moving one into the section and changing a student's class.",
        hi: 'यह स्टूडेंट जोड़ने, एनरोल करने, सेक्शन में भेजने और क्लास बदलने, सब पर लागू है।',
      },
      {
        en: 'The reason is kept with the student’s place in the section.',
        hi: 'कारण उस सेक्शन में स्टूडेंट की जगह के साथ सेव रहता है।',
      },
      {
        en: 'An import gives no reason, so its rows for a full section are not created.',
        hi: 'इम्पोर्ट में कारण नहीं होता, इसलिए भरे हुए सेक्शन वाली उसकी लाइनें नहीं बनतीं।',
      },
      {
        en: 'Approving an application for a full section follows the same rule: the approver writes the reason.',
        hi: 'भरे हुए सेक्शन के लिए एप्लीकेशन अप्रूव करने पर भी यही नियम है: अप्रूव करने वाला कारण लिखता है।',
      },
      {
        en: 'A student whose status goes back to Enrolled keeps their place in the section, even when it is full.',
        hi: 'जिस स्टूडेंट का स्टेटस फिर से एनरोल्ड होता है, उसकी सेक्शन में जगह बनी रहती है, सेक्शन भरा हो तब भी।',
      },
      {
        en: 'Year-end promotion also plans sections up to this number.',
        hi: 'साल के आखिर का प्रमोशन भी सेक्शन इसी संख्या तक भरता है।',
      },
    ],
  },
  exemptionAllowed: {
    title: { en: 'Allow exemptions', hi: 'छूट की इजाज़त दें' },
    body: {
      en: 'Whether a section at its hard maximum may take one more student when a reason is given.',
      hi: 'अधिकतम सीमा पर पहुँचा सेक्शन कारण देने पर एक और स्टूडेंट ले सकता है या नहीं।',
    },
    points: [
      {
        en: 'On: the person placing the student writes why, and the reason is kept.',
        hi: 'चालू: स्टूडेंट को रखने वाला कारण लिखता है, और कारण सेव रहता है।',
      },
      {
        en: 'Off: a full section takes no more students, with or without a reason. Choose a section with room, or raise the hard maximum.',
        hi: 'बंद: भरा हुआ सेक्शन कोई और स्टूडेंट नहीं लेता, कारण हो या न हो। जगह वाला सेक्शन चुनें, या अधिकतम सीमा बढ़ाएँ।',
      },
    ],
  },
  tcClearanceDepartments: {
    title: {
      en: 'Departments that clear a transfer certificate',
      hi: 'TC क्लीयर करने वाले डिपार्टमेंट',
    },
    body: {
      en: 'Each department ticked here must clear a new TC request before the TC is prepared.',
      hi: 'यहाँ चुने गए हर डिपार्टमेंट के क्लीयर करने के बाद ही नई TC रिक्वेस्ट का TC तैयार होता है।',
    },
    points: [
      {
        en: "A department's own staff record each decision by hand on the TC clearance page; Campilot does not check fees or books itself.",
        hi: 'हर डिपार्टमेंट का स्टाफ़ TC क्लीयरेंस पेज पर अपना फ़ैसला खुद दर्ज करता है; Campilot फ़ीस या किताबें खुद नहीं जाँचता।',
      },
      {
        en: 'The principal can clear any department in its place with a written reason. Unpaid fees never stop a TC.',
        hi: 'प्रिंसिपल लिखित कारण के साथ किसी भी डिपार्टमेंट की जगह क्लीयर कर सकते हैं। बकाया फ़ीस से TC कभी नहीं रुकता।',
      },
      {
        en: 'A request keeps the departments it was made with: a change here applies to new requests only.',
        hi: 'हर रिक्वेस्ट उन्हीं डिपार्टमेंट के साथ चलती है जो उसके बनते समय थे: यहाँ का बदलाव सिर्फ़ नई रिक्वेस्ट पर लागू होता है।',
      },
    ],
    options: helpOptions<TcClearanceDepartment>({
      ACCOUNTS: {
        en: 'The accounts desk confirms the fees are settled.',
        hi: 'अकाउंट्स डेस्क कन्फ़र्म करता है कि फ़ीस का हिसाब पूरा है।',
      },
      LIBRARY: {
        en: 'The librarian confirms every book is returned.',
        hi: 'लाइब्रेरियन कन्फ़र्म करता है कि सारी किताबें वापस आ गईं।',
      },
      LAB: {
        en: 'The lab in-charge confirms no equipment is due.',
        hi: 'लैब इंचार्ज कन्फ़र्म करता है कि कोई सामान बाकी नहीं है।',
      },
      TRANSPORT: {
        en: 'The transport in-charge confirms the bus pass and dues.',
        hi: 'ट्रांसपोर्ट इंचार्ज बस पास और बकाया कन्फ़र्म करता है।',
      },
      HOSTEL: {
        en: 'The hostel warden confirms the room is handed back.',
        hi: 'हॉस्टल वार्डन कन्फ़र्म करता है कि कमरा वापस मिल गया।',
      },
    }),
  },
});
