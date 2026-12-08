// libs/database/src/seed/demo/privacy-notices.ts

import { and, eq, gt } from 'drizzle-orm';
import { privacyNotices, SYSTEM_USER_ID } from '../../index.ts';
import type { DrizzleDB } from '../../providers.ts';

const SAMPLE_TEXTS = {
  en: `This is sample text for a demo institute. It is not a legal notice.

What we collect
The details on the admission form: the student's name, date of birth, address and class, and the contact details of the guardians.

Why we collect it
To admit and teach the student, to record attendance and results, and to reach the guardians.

Who sees it
The staff of this institute who need it for their work.

How long we keep it
As long as the student studies here, and afterwards as long as the records must be kept.

Your rights
You can ask to see or correct the details, and you can withdraw a consent at any time.

Whom to contact
The office of this institute.`,
  hi: `यह डेमो संस्थान के लिए सैंपल टेक्स्ट है। यह कोई लीगल नोटिस नहीं है।

हम क्या जानकारी लेते हैं
एडमिशन फ़ॉर्म की जानकारी: स्टूडेंट का नाम, जन्म तारीख, पता और क्लास, और अभिभावकों के संपर्क नंबर।

क्यों लेते हैं
एडमिशन और पढ़ाई के लिए, अटेंडेंस और रिज़ल्ट रखने के लिए, और अभिभावकों से संपर्क करने के लिए।

कौन देखता है
इस संस्थान का वह स्टाफ़ जिसे अपने काम के लिए ज़रूरत है।

कितने समय तक रखते हैं
जब तक स्टूडेंट यहाँ पढ़ता है, और उसके बाद जब तक रिकॉर्ड रखना ज़रूरी है।

आपके अधिकार
आप जानकारी देख सकते हैं, ठीक करवा सकते हैं और कोई भी सहमति कभी भी वापस ले सकते हैं।

किससे संपर्क करें
इस संस्थान का ऑफ़िस।`,
} as const;

/** Version 1 in English and Hindi. An institute that already published a notice keeps its own. */
export async function seedPrivacyNotices(tx: DrizzleDB, instituteIds: string[]) {
  for (const tenantId of instituteIds) {
    const existing = await tx.$count(
      privacyNotices,
      and(
        eq(privacyNotices.tenantId, tenantId),
        eq(privacyNotices.language, 'en'),
        gt(privacyNotices.noticeVersion, 0),
      ),
    );
    if (existing > 0) continue;
    await tx.insert(privacyNotices).values(
      (['en', 'hi'] as const).map((language) => ({
        tenantId,
        noticeVersion: 1,
        language,
        content: SAMPLE_TEXTS[language],
        isActive: true,
        publishedAt: new Date(),
        createdBy: SYSTEM_USER_ID,
        updatedBy: SYSTEM_USER_ID,
      })),
    );
  }
}
