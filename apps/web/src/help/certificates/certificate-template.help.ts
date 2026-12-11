import { defineFieldHelp } from '@roviq/ui';

export const certificateTemplateHelp = defineFieldHelp('certificates.template', {
  type: {
    title: { en: 'Certificate type', hi: 'सर्टिफिकेट का प्रकार' },
    body: {
      en: 'Which certificate this template issues. The certificates page lists requests by type, and the type cannot change later.',
      hi: 'यह टेम्पलेट कौन सा सर्टिफिकेट देता है। सर्टिफिकेट पेज रिक्वेस्ट को प्रकार से दिखाता है, और बाद में प्रकार नहीं बदलता।',
    },
    points: [
      {
        en: 'The transfer certificate (TC) has its own page and register; it has no template here.',
        hi: 'ट्रांसफर सर्टिफिकेट (TC) का अपना पेज और रजिस्टर है; उसका यहाँ टेम्पलेट नहीं है।',
      },
      {
        en: 'In some states the Leaving Certificate is the transfer document; there, use the TC page instead.',
        hi: 'कुछ राज्यों में लीविंग सर्टिफिकेट ही ट्रांसफर का कागज़ है; वहाँ इसकी जगह TC पेज इस्तेमाल करें।',
      },
    ],
  },
  templateContent: {
    title: { en: 'Certificate text', hi: 'सर्टिफिकेट का टेक्स्ट' },
    hint: {
      en: 'Words in {{double braces}} are filled in for each student.',
      hi: '{{डबल ब्रैकेट}} वाले शब्द हर स्टूडेंट के लिए भरे जाते हैं।',
    },
    body: {
      en: 'The wording printed under the certificate title, on your letterhead. Leave a blank line between paragraphs.',
      hi: 'सर्टिफिकेट के टाइटल के नीचे, आपके लेटरहेड पर छपने वाले शब्द। पैराग्राफ़ के बीच एक खाली लाइन छोड़ें।',
    },
    points: [
      {
        en: "Campilot fills its own fields, such as {{studentName}} or {{dateOfBirth}}, from the student's record when the certificate is requested.",
        hi: 'Campilot अपने फ़ील्ड, जैसे {{studentName}} या {{dateOfBirth}}, सर्टिफिकेट की रिक्वेस्ट करते समय स्टूडेंट के रिकॉर्ड से भरता है।',
      },
      {
        en: 'Any other {{name}} must be one of the fields below, typed in by whoever requests the certificate.',
        hi: 'कोई और {{name}} नीचे दिए फ़ील्ड में से होना चाहिए, जिसे सर्टिफिकेट की रिक्वेस्ट करने वाला भरता है।',
      },
      {
        en: "If a student's record lacks a fact the text prints, such as the mother's name, the certificate cannot be requested for that student.",
        hi: 'अगर स्टूडेंट के रिकॉर्ड में टेक्स्ट में छपने वाली कोई जानकारी नहीं है, जैसे माता का नाम, तो उस स्टूडेंट के लिए सर्टिफिकेट की रिक्वेस्ट नहीं हो सकती।',
      },
      {
        en: "Read the wording before the first certificate: it is a statement in your institute's name.",
        hi: 'पहला सर्टिफिकेट देने से पहले शब्द पढ़ लें: यह आपके संस्थान के नाम से दिया गया बयान है।',
      },
    ],
    avoid: {
      en: 'Do not state anything Campilot does not hold or the requester does not type, such as fees paid.',
      hi: 'ऐसी बात न लिखें जो न Campilot में है न रिक्वेस्ट करने वाला भरता है, जैसे फ़ीस जमा होना।',
    },
  },
  fields: {
    title: { en: 'Fields to fill', hi: 'भरने वाले फ़ील्ड' },
    body: {
      en: 'Details Campilot does not hold, typed in when the certificate is requested, such as the event of a sports certificate.',
      hi: 'वह जानकारी जो Campilot में नहीं है और सर्टिफिकेट की रिक्वेस्ट करते समय भरी जाती है, जैसे स्पोर्ट्स सर्टिफिकेट का इवेंट।',
    },
    points: [
      {
        en: 'The key is the name used in the text, in camelCase: eventName becomes {{eventName}}.',
        hi: 'की वह नाम है जो टेक्स्ट में आता है, camelCase में: eventName से {{eventName}} बनता है।',
      },
      {
        en: 'A required field must be filled before the certificate can be requested.',
        hi: 'ज़रूरी फ़ील्ड भरे बिना सर्टिफिकेट की रिक्वेस्ट नहीं हो सकती।',
      },
    ],
  },
  approvalChain: {
    title: { en: 'Approval chain', hi: 'अप्रूवल चेन' },
    body: {
      en: 'Roles that must approve a certificate, in order, before it can be issued. Leave it empty to issue without approval.',
      hi: 'वे रोल जो सर्टिफिकेट जारी होने से पहले, क्रम से, उसे अप्रूव करते हैं। खाली छोड़ें तो बिना अप्रूवल के जारी होगा।',
    },
    points: [
      {
        en: 'Only an active role that may approve and reject every certificate can be added, such as the principal.',
        hi: 'सिर्फ़ वही ऐक्टिव रोल जोड़ा जा सकता है जो हर सर्टिफिकेट अप्रूव और रिजेक्ट कर सकता है, जैसे प्रिंसिपल।',
      },
      {
        en: 'The person who requested a certificate does not approve it, even with the right role.',
        hi: 'जिसने सर्टिफिकेट की रिक्वेस्ट की, वह उसे अप्रूव नहीं करता, चाहे उसका रोल सही हो।',
      },
      {
        en: 'A rejection at any step cancels the certificate, with the reason given.',
        hi: 'किसी भी स्टेप पर रिजेक्ट होने पर सर्टिफिकेट कारण के साथ कैंसल हो जाता है।',
      },
      {
        en: 'A change applies to new requests; one already requested keeps its chain.',
        hi: 'बदलाव नई रिक्वेस्ट पर लागू होता है; पहले की गई रिक्वेस्ट के शब्द और चेन वही रहते हैं।',
      },
    ],
  },
});
