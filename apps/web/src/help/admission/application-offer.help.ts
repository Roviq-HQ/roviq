import { MAX_OFFER_VALIDITY_DAYS } from '@roviq/common-types';
import { defineFieldHelp } from '@roviq/ui';

export const applicationOfferHelp = defineFieldHelp('admission.offer', {
  acceptBy: {
    title: { en: 'Last day to accept', hi: 'एक्सेप्ट करने की आख़िरी तारीख' },
    body: {
      en: 'The last day the family can accept this offer.',
      hi: 'वह आख़िरी दिन जब तक परिवार यह ऑफर एक्सेप्ट कर सकता है।',
    },
    points: [
      {
        en: 'The offer stays open until the end of this day, in the institute’s time zone.',
        hi: 'ऑफर इस दिन के ख़त्म होने तक खुला रहता है, इंस्टीट्यूट के टाइम ज़ोन में।',
      },
      {
        en: 'After that nobody can accept it, and it becomes Expired within 15 minutes. An expired offer cannot be opened again.',
        hi: 'उसके बाद इसे कोई एक्सेप्ट नहीं कर सकता, और 15 मिनट में इसका स्टेटस "समाप्त" हो जाता है। ऐसा ऑफर दोबारा नहीं खुलता।',
      },
      {
        en: 'While the offer is open you can move this day with Change deadline.',
        hi: 'जब तक ऑफर खुला है, "डेडलाइन बदलें" से यह तारीख बदली जा सकती है।',
      },
      {
        en: 'Choose a day from today up to {days} days ahead.',
        hi: 'आज से लेकर अगले {days} दिन तक की कोई तारीख चुनें।',
      },
    ],
    values: { days: MAX_OFFER_VALIDITY_DAYS },
    example: {
      en: 'Offer made on 1 March with 8 March as the last day: the family can accept until midnight at the end of 8 March.',
      hi: '1 मार्च को दिए ऑफर में आख़िरी तारीख 8 मार्च है: परिवार 8 मार्च की रात 12 बजे तक एक्सेप्ट कर सकता है।',
    },
  },
});
