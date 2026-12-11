import { defineFieldHelp, helpOptions } from '@roviq/ui';

export const planFormHelp = defineFieldHelp('resellerBilling.plan', {
  code: {
    title: { en: 'Plan code', hi: 'प्लान का कोड' },
    body: {
      en: 'The short code the system uses for this plan in API calls, audit logs and reports. Institutes never see it.',
      hi: 'सिस्टम में इस प्लान का छोटा कोड, जो API कॉल, ऑडिट लॉग और रिपोर्ट में चलता है। संस्थान इसे नहीं देखते।',
    },
    points: [
      {
        en: 'Keep it short, stable and easy to recognise.',
        hi: 'छोटा, पक्का और आसानी से पहचाना जाने वाला रखें।',
      },
      {
        en: 'It cannot be changed later, because that would break the reports.',
        hi: 'बाद में बदला नहीं जा सकता, वरना रिपोर्ट का सिलसिला टूट जाएगा।',
      },
    ],
    example: { en: 'PRO · STARTER-24 · ENTERPRISE_V2', hi: 'PRO · STARTER-24 · ENTERPRISE_V2' },
    avoid: {
      en: 'Timestamps, UUIDs or internal ticket numbers.',
      hi: 'टाइमस्टैम्प, UUID या इंटरनल टिकट नंबर।',
    },
  },
  amount: {
    title: { en: 'Amount', hi: 'रकम' },
    body: {
      en: 'The price for one billing cycle, in Indian rupees.',
      hi: 'एक बिलिंग साइकिल की कीमत, रुपये में।',
    },
    points: [
      {
        en: 'It is stored in paise and shown in Indian numbering.',
        hi: 'यह पैसे में सेव होती है और इंडियन नंबरिंग में दिखती है।',
      },
    ],
    example: { en: '₹1,00,000', hi: '₹1,00,000' },
  },
  interval: {
    title: { en: 'Billing interval', hi: 'बिलिंग का अंतराल' },
    body: {
      en: 'How often the institute is charged.',
      hi: 'संस्थान से कितनी बार पैसे लिए जाएँगे।',
    },
    points: [
      {
        en: 'Longer intervals usually give a discount and fewer failed payments, but tie the institute in for longer.',
        hi: 'लंबा अंतराल आम तौर पर डिस्काउंट देता है और फ़ेल पेमेंट कम करता है, पर संस्थान ज़्यादा समय के लिए बँध जाता है।',
      },
    ],
    options: helpOptions<'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL'>({
      MONTHLY: { en: 'Every month. Most flexible.', hi: 'हर महीने। सबसे आसान।' },
      QUARTERLY: { en: 'Every 3 months, small discount.', hi: 'हर 3 महीने में, थोड़ा डिस्काउंट।' },
      SEMI_ANNUAL: {
        en: 'Every 6 months, matches institute fee cycles.',
        hi: 'हर 6 महीने में, संस्थान की फ़ीस साइकिल से मेल खाता है।',
      },
      ANNUAL: {
        en: 'Once a year. Best for large contracts and GST.',
        hi: 'साल में एक बार। बड़े कॉन्ट्रैक्ट और GST के लिए सबसे अच्छा।',
      },
    }),
  },
  trialDays: {
    title: { en: 'Trial days', hi: 'ट्रायल के दिन' },
    body: {
      en: 'Days the institute uses the plan free before the first invoice.',
      hi: 'पहले इनवॉइस से पहले संस्थान जितने दिन प्लान मुफ़्त चलाता है।',
    },
    points: [
      {
        en: 'The trial is given once per institute for this plan. A later subscription of the same institute to this plan starts without free days and is billed from day one.',
        hi: 'ट्रायल हर संस्थान को इस प्लान पर एक ही बार मिलता है। उसी संस्थान का इस प्लान पर अगला सब्सक्रिप्शन बिना मुफ़्त दिनों के शुरू होता है और पहले दिन से उसका बिल बनता है।',
      },
      {
        en: 'Leave 0 if the sale was done offline and the institute pays from day one.',
        hi: 'सेल ऑफ़लाइन हो चुकी हो और संस्थान पहले दिन से पेमेंट करे तो 0 रखें।',
      },
    ],
  },
  limits: {
    title: { en: 'Capacity limits', hi: 'क्षमता की सीमा' },
    body: {
      en: 'The most each institute on this plan may use.',
      hi: 'इस प्लान पर हर संस्थान ज़्यादा से ज़्यादा कितना इस्तेमाल कर सकता है।',
    },
    points: [
      {
        en: 'Campilot checks the storage limit: an upload that would go past it is refused.',
        hi: 'Campilot स्टोरेज की सीमा जाँचता है: जो फ़ाइल सीमा पार कराए, वह अपलोड नहीं होती।',
      },
      {
        en: 'The student and staff limits are saved with the plan but not checked when someone is added.',
        hi: 'स्टूडेंट और स्टाफ की सीमा प्लान में सेव होती है, पर किसी को जोड़ते समय जाँची नहीं जाती।',
      },
      {
        en: 'Leave a field blank for unlimited.',
        hi: 'कोई फ़ील्ड खाली छोड़ने पर वह अनलिमिटेड होती है।',
      },
      {
        en: 'Limits apply per institute, not across all institutes on the plan.',
        hi: 'सीमा हर संस्थान पर अलग लगती है, प्लान के सारे संस्थानों पर मिलाकर नहीं।',
      },
    ],
    example: {
      en: 'A Starter plan: 200 students, 20 staff, 500 MB storage.',
      hi: 'स्टार्टर प्लान: 200 स्टूडेंट, 20 स्टाफ, 500 MB स्टोरेज।',
    },
  },
  features: {
    title: { en: 'Paid features', hi: 'पेड फ़ीचर' },
    body: {
      en: 'Parts of Campilot sold on top of the basic product. An institute on this plan can use each ticked one.',
      hi: 'Campilot के वे हिस्से जो बेसिक प्रोडक्ट के ऊपर बिकते हैं। इस प्लान का संस्थान हर टिक किया फ़ीचर इस्तेमाल कर सकता है।',
    },
    points: [
      {
        en: 'An institute without a feature sees its pages with a lock and a note to ask for it; nothing it saved is deleted.',
        hi: 'जिस संस्थान के पास फ़ीचर नहीं है, उसे पेज पर ताला और माँगने का संदेश दिखता है; उसका सेव किया कुछ भी डिलीट नहीं होता।',
      },
      {
        en: 'Ticking or unticking reaches every institute on the plan at once, without a new sign-in.',
        hi: 'टिक करना या हटाना प्लान के हर संस्थान पर तुरंत लागू होता है, दोबारा लॉग इन किए बिना।',
      },
    ],
    example: {
      en: 'A Pro plan with Report cards ticked; a Free plan with none.',
      hi: 'प्रो प्लान में रिपोर्ट कार्ड टिक; फ़्री प्लान में कोई नहीं।',
    },
  },
});
