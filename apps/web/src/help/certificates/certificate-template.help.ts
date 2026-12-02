import { defineFieldHelp } from '@roviq/ui';

export const certificateTemplateHelp = defineFieldHelp('certificates.template', {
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
        en: "Roviq fills its own fields, such as {{studentName}} or {{dateOfBirth}}, from the student's record when the certificate is requested.",
        hi: 'Roviq अपने फ़ील्ड, जैसे {{studentName}} या {{dateOfBirth}}, सर्टिफिकेट माँगते समय स्टूडेंट के रिकॉर्ड से भरता है।',
      },
      {
        en: 'Any other {{name}} must be one of the fields below, typed in by whoever requests the certificate.',
        hi: 'कोई और {{name}} नीचे दिए फ़ील्ड में से होना चाहिए, जिसे सर्टिफिकेट माँगने वाला भरता है।',
      },
      {
        en: "Read the wording before the first certificate: it is a statement in your institute's name.",
        hi: 'पहला सर्टिफिकेट देने से पहले शब्द पढ़ लें: यह आपके संस्थान के नाम से दिया गया बयान है।',
      },
    ],
    avoid: {
      en: 'Do not state anything Roviq does not hold or the requester does not type, such as fees paid.',
      hi: 'ऐसी बात न लिखें जो न Roviq में है न माँगने वाला भरता है, जैसे फ़ीस जमा होना।',
    },
  },
  fields: {
    title: { en: 'Fields to fill', hi: 'भरने वाले फ़ील्ड' },
    body: {
      en: 'Details Roviq does not hold, typed in when the certificate is requested, such as the event of a sports certificate.',
      hi: 'वह जानकारी जो Roviq में नहीं है और सर्टिफिकेट माँगते समय भरी जाती है, जैसे स्पोर्ट्स सर्टिफिकेट का इवेंट।',
    },
    points: [
      {
        en: 'The key is the name used in the text, in camelCase: eventName becomes {{eventName}}.',
        hi: 'की वह नाम है जो टेक्स्ट में आता है, camelCase में: eventName से {{eventName}} बनता है।',
      },
      {
        en: 'A required field must be filled before the certificate can be requested.',
        hi: 'ज़रूरी फ़ील्ड भरे बिना सर्टिफिकेट नहीं माँगा जा सकता।',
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
        en: 'Only a role that may approve and reject certificates can be added, such as the principal.',
        hi: 'सिर्फ़ वही रोल जोड़ा जा सकता है जो सर्टिफिकेट अप्रूव और रिजेक्ट कर सकता है, जैसे प्रिंसिपल।',
      },
      {
        en: 'A rejection at any step cancels the certificate, with the reason given.',
        hi: 'किसी भी स्टेप पर रिजेक्ट होने पर सर्टिफिकेट कारण के साथ कैंसल हो जाता है।',
      },
      {
        en: 'A change applies to new requests; one already requested keeps its chain.',
        hi: 'बदलाव नई माँगों पर लागू होता है; पहले माँगे गए सर्टिफिकेट की चेन वही रहती है।',
      },
    ],
  },
});
