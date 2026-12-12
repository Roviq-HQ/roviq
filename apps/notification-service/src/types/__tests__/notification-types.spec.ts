import { NOTIFICATION_TYPE_VALUES } from '@roviq/common-types';
import { describe, expect, it, vi } from 'vitest';
import { billingEventType } from '../billing-event.type.ts';
import {
  composeDigest,
  composeInApp,
  composeOutside,
  composeSecret,
  type RegularMessage,
} from '../compose.ts';
import { channelsOf } from '../flow.ts';
import { LOCALES } from '../notification-type.ts';
import {
  PLATFORM_TYPES,
  REGULAR_TYPES,
  type RegularPayload,
  type RegularTypeKey,
  SECRET_TYPES,
} from '../registry.ts';

const SAMPLES: { [K in RegularTypeKey]: RegularMessage<K> } = {
  ATTENDANCE_ABSENT: {
    type: 'ATTENDANCE_ABSENT',
    params: {
      sessionId: 'session-1',
      studentId: 'membership-student-1',
      studentName: 'Aarav Sharma',
      status: 'ABSENT',
      markedAt: '2026-11-22T03:35:00.000Z',
      sessionDate: '2026-11-22',
      sectionName: 'A',
      standardName: 'Class 5',
    },
  },
  FEE_OVERDUE: {
    type: 'FEE_OVERDUE',
    params: {
      studentId: 'membership-student-1',
      studentName: 'Aarav Sharma',
      feeId: 'fee-1',
      amount: 5000,
      currency: 'INR',
      dueDate: '2026-04-10',
      daysOverdue: 12,
      feeType: 'Tuition',
    },
  },
  FEE_REMINDER: {
    type: 'FEE_REMINDER',
    params: {
      studentId: 'membership-student-1',
      studentName: 'Aarav Sharma',
      feeId: 'fee-1',
      amount: 5000,
      currency: 'INR',
      dueDate: '2026-04-10',
      feeType: 'Tuition',
      feePeriod: 'April 2026',
    },
  },
  LEAVE_DECIDED: {
    type: 'LEAVE_DECIDED',
    params: {
      leaveId: 'leave-1',
      status: 'APPROVED',
      audience: 'guardian',
      applicantName: 'Ishaan Kapoor',
      startDate: '2026-11-24',
      endDate: '2026-11-26',
    },
  },
  APPROVAL_REQUESTED: {
    type: 'APPROVAL_REQUESTED',
    params: {
      approvalType: 'Leave',
      requesterName: 'Priya Verma',
      summary: 'Two days, family function',
      entityId: 'leave-1',
    },
  },
  APPROVAL_RESOLVED: {
    type: 'APPROVAL_RESOLVED',
    params: { approvalType: 'Leave', status: 'REJECTED', reviewerName: 'Principal', remarks: null },
  },
  AUTH_LOGIN: {
    type: 'AUTH_LOGIN',
    params: {
      ip: '203.0.113.7',
      at: '2026-11-22T12:47:00.000Z',
      accountPath: '/institute/account',
    },
  },
  AUTH_PASSWORD_RESET: {
    type: 'AUTH_PASSWORD_RESET',
    params: { ip: null, at: '2026-04-10T04:30:00.000Z', accountPath: '/institute/account' },
  },
  AUTH_NEW_DEVICE: {
    type: 'AUTH_NEW_DEVICE',
    params: { ip: '203.0.113.7', at: '2026-04-10T04:30:00.000Z', accountPath: '/reseller/account' },
  },
  AUTH_ACCOUNT_LOCKED: {
    type: 'AUTH_ACCOUNT_LOCKED',
    params: { ip: '203.0.113.7', at: '2026-04-10T04:30:00.000Z', accountPath: '/admin/account' },
  },
  AUTH_SESSION_REVOKED: {
    type: 'AUTH_SESSION_REVOKED',
    params: { ip: null, at: '2026-04-10T04:30:00.000Z', accountPath: '/institute/account' },
  },
  BILLING_EVENT: {
    type: 'BILLING_EVENT',
    params: {
      kind: 'payment-failed',
      subscriptionId: 'subscription-1',
      instituteId: 'institute-1',
      instituteName: 'Saraswati Vidya Mandir',
      planName: 'Standard',
      planAmount: 99900,
      planCurrency: 'INR',
      suspendsAt: null,
      path: '/institute/billing',
    },
  },
  SECTION_CAPACITY_WARNING: {
    type: 'SECTION_CAPACITY_WARNING',
    params: {
      sectionId: 'section-1',
      standardId: 'standard-1',
      sectionName: { en: 'A' },
      standardName: { en: 'Class 5' },
      currentStrength: 40,
      optimal: 40,
    },
  },
  RESELLER_DELETED: {
    type: 'RESELLER_DELETED',
    params: {
      resellerId: 'reseller-1',
      resellerName: 'Sunrise Partners',
      instituteName: { en: 'Saraswati Vidya Mandir', hi: 'सरस्वती विद्या मंदिर' },
    },
  },
  MESSAGING_SENDER_USAGE: {
    type: 'MESSAGING_SENDER_USAGE',
    params: {
      senderId: 'sender-1',
      displayNumber: '+910000000000',
      owner: null,
      shareOf: null,
      threshold: 80,
      sent: 80_000,
      cap: 100_000,
    },
  },
  MESSAGING_DELIVERIES_UNCONFIRMED: {
    type: 'MESSAGING_DELIVERIES_UNCONFIRMED',
    params: {
      senderId: 'sender-1',
      displayNumber: '+910000000000',
      owner: null,
      category: 'AUTHENTICATION',
      count: 1200,
    },
  },
};

const DEVANAGARI = /[ऀ-ॿ]/;

describe('notification type registry', () => {
  it('should cover every notification type exactly once', () => {
    const keys = [
      ...Object.keys(SECRET_TYPES),
      ...Object.keys(REGULAR_TYPES),
      ...Object.keys(PLATFORM_TYPES),
    ].sort();

    expect(keys).toEqual([...NOTIFICATION_TYPE_VALUES].sort());
  });

  it('should key every type module under its own key', () => {
    for (const [key, type] of Object.entries(SECRET_TYPES)) expect(type.key).toBe(key);
    for (const [key, type] of Object.entries(REGULAR_TYPES)) expect(type.key).toBe(key);
    for (const [key, type] of Object.entries(PLATFORM_TYPES)) expect(type.key).toBe(key);
  });
});

describe('platform type copy', () => {
  const params = { requestedAt: '2026-11-24T10:15:00.000Z' };

  it('should say on every channel and in both languages that no action is needed', () => {
    for (const channel of ['EMAIL', 'PUSH', 'SMS', 'WHATSAPP'] as const) {
      const en = PLATFORM_TYPES.DELIVERY_CANARY.outsideCopy(params, channel, 'en');
      const hi = PLATFORM_TYPES.DELIVERY_CANARY.outsideCopy(params, channel, 'hi');
      expect(en.body).toMatch(/no action is needed/i);
      expect(hi.body).toMatch(DEVANAGARI);
    }
  });

  it('should name the time of the check in India time', () => {
    expect(PLATFORM_TYPES.DELIVERY_CANARY.outsideCopy(params, 'SMS', 'en').body).toBe(
      'Campilot: Delivery check of 24 Nov 2026, 15:45 IST. This message tests sending; no action is needed.',
    );
  });
});

describe('regular type copy', () => {
  const samples: RegularPayload[] = Object.values(SAMPLES);

  it.each(samples.map((s) => [s.type, s] as const))(
    '%s has English and Hindi in-app copy',
    (_key, sample) => {
      const copy = composeInApp(sample);

      expect(copy.title.en).not.toBe('');
      expect(copy.body.en).not.toBe('');
      expect(copy.title.hi).toMatch(DEVANAGARI);
      expect(copy.body.hi).toMatch(DEVANAGARI);
      expect(typeof copy.data.path).toBe('string');
    },
  );

  it.each(samples.map((s) => [s.type, s] as const))(
    '%s has outside copy for each of its channels in both locales',
    (_key, sample) => {
      for (const channel of channelsOf(REGULAR_TYPES[sample.type].flow)) {
        const en = composeOutside(sample, channel, 'en');
        const hi = composeOutside(sample, channel, 'hi');

        expect(en.body).not.toBe('');
        // A push body may be only names and tenant text; its title carries the Hindi.
        expect(`${hi.subject} ${hi.body}`).toMatch(DEVANAGARI);
        if (channel === 'EMAIL') {
          expect(en.subject).not.toBe('');
          expect(hi.subject).not.toBe('');
        }
      }
    },
  );

  it('should word a single absence for the guardian in each locale', () => {
    const sample = SAMPLES.ATTENDANCE_ABSENT;

    expect(composeInApp(sample)).toEqual({
      title: { en: 'Absence recorded', hi: 'ऐब्सेंट दर्ज' },
      body: {
        en: 'Your ward Aarav Sharma (Class 5-A) was marked absent on 22 November 2026. Please contact the institute if this is incorrect.',
        hi: '22 नवंबर 2026 को आपके बच्चे Aarav Sharma (Class 5-A) को ऐब्सेंट दर्ज किया गया। यदि यह सही नहीं है तो कृपया संस्थान से संपर्क करें।',
      },
      data: {
        sessionId: 'session-1',
        studentId: 'membership-student-1',
        path: '/institute/attendance',
      },
    });
    expect(composeOutside(sample, 'EMAIL', 'en')).toEqual({
      subject: 'Attendance alert: Aarav Sharma was absent',
      body: 'Your ward Aarav Sharma (Class 5-A) was marked absent on 22 November 2026.',
    });
    expect(composeOutside(sample, 'EMAIL', 'hi')).toEqual({
      subject: 'अटेंडेंस नोटिफ़िकेशन: Aarav Sharma ऐब्सेंट',
      body: '22 नवंबर 2026 को आपके बच्चे Aarav Sharma (Class 5-A) को ऐब्सेंट दर्ज किया गया।',
    });
    expect(composeOutside(sample, 'WHATSAPP', 'hi')).toEqual({
      subject: 'अटेंडेंस नोटिफ़िकेशन',
      body: 'अटेंडेंस अपडेट: Aarav Sharma को, Class 5-A में, ऐब्सेंट मार्क किया गया, तारीख 22 नवंबर 2026। अगर यह सही नहीं है, तो संस्थान से संपर्क करें।',
    });
  });

  it('should word a late arrival with only a section, and without a name', () => {
    const late: RegularMessage<'ATTENDANCE_ABSENT'> = {
      type: 'ATTENDANCE_ABSENT',
      params: {
        ...SAMPLES.ATTENDANCE_ABSENT.params,
        studentName: null,
        status: 'LATE',
        standardName: null,
      },
    };

    expect(composeOutside(late, 'EMAIL', 'en')).toEqual({
      subject: 'Attendance alert: your ward was late',
      body: 'Your ward (Section A) was marked late on 22 November 2026.',
    });
    expect(composeOutside(late, 'EMAIL', 'hi')).toEqual({
      subject: 'अटेंडेंस नोटिफ़िकेशन: आपका बच्चा लेट',
      body: '22 नवंबर 2026 को आपके बच्चे (सेक्शन A) को लेट दर्ज किया गया।',
    });
  });

  it('should leave the date out, never print a timestamp, when the session date is missing or invalid', () => {
    for (const sessionDate of [null, '2026-02-30', '2026-11-22T03:35:00.000Z']) {
      const message: RegularMessage<'ATTENDANCE_ABSENT'> = {
        type: 'ATTENDANCE_ABSENT',
        params: { ...SAMPLES.ATTENDANCE_ABSENT.params, sessionDate, sectionName: null },
      };

      expect(composeInApp(message).body).toEqual({
        en: 'Your ward Aarav Sharma was marked absent. Please contact the institute if this is incorrect.',
        hi: 'आपके बच्चे Aarav Sharma को ऐब्सेंट दर्ज किया गया। यदि यह सही नहीं है तो कृपया संस्थान से संपर्क करें।',
      });
    }
  });

  it('should keep a calendar date on its own day west of UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const message: RegularMessage<'ATTENDANCE_ABSENT'> = {
      type: 'ATTENDANCE_ABSENT',
      params: { ...SAMPLES.ATTENDANCE_ABSENT.params, sessionDate: '2026-01-01' },
    };

    try {
      expect(composeOutside(message, 'WHATSAPP', 'en').body).toBe(
        'Attendance update for Aarav Sharma in Class 5-A: marked absent on 1 January 2026. Please contact the institute if this is not correct.',
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  describe('a sender near its daily limit', () => {
    const platform = SAMPLES.MESSAGING_SENDER_USAGE;
    const name = { en: 'Saraswati Vidya Mandir', hi: 'सरस्वती विद्या मंदिर' };
    const withParams = (
      change: Partial<typeof platform.params>,
    ): RegularMessage<'MESSAGING_SENDER_USAGE'> => ({
      type: 'MESSAGING_SENDER_USAGE',
      params: { ...platform.params, ...change },
    });
    const full = { threshold: 100, sent: 100_000 };

    it("should name the platform's number, the use, the first step and where", () => {
      expect(composeOutside(platform, 'EMAIL', 'en')).toEqual({
        subject: "The platform's WhatsApp number +910000000000 has used 80% of its daily limit",
        body: "The platform's WhatsApp number +910000000000 sent 80,000 messages in the last 24 hours; its limit is 1,00,000. At the limit, ordinary messages are skipped and critical ones wait. First find the institute that is sending (adminWhatsAppUsage in the admin API). If the limit is too low, have the provider raise the number's limit, then raise dailyCap with adminUpdateMessagingSender. Messages older than 24 hours leave the count by themselves. Each level is reported once a day.",
      });
      expect(composeOutside(platform, 'EMAIL', 'hi')).toEqual({
        subject: 'प्लेटफ़ॉर्म के WhatsApp नंबर +910000000000 की रोज़ की लिमिट 80% इस्तेमाल हो गई',
        body: 'प्लेटफ़ॉर्म के WhatsApp नंबर +910000000000 से पिछले 24 घंटों में 80,000 मैसेज गए; लिमिट 1,00,000 है। लिमिट पूरी होने पर साधारण मैसेज नहीं जाएँगे, और ज़रूरी मैसेज रुककर जाएँगे। पहले देखें कि कौन सा संस्थान ज़्यादा मैसेज भेज रहा है (एडमिन API में adminWhatsAppUsage)। ज़रूरत हो, तो प्रोवाइडर से नंबर की लिमिट बढ़वाएँ और फिर adminUpdateMessagingSender से dailyCap बढ़ाएँ। 24 घंटे से पुराने मैसेज अपने आप गिनती से हट जाते हैं। हर स्तर का मैसेज दिन में एक बार आता है।',
      });
    });

    it("should name the institute of an institute's own number", () => {
      expect(composeOutside(withParams({ owner: name }), 'EMAIL', 'en').subject).toBe(
        'The WhatsApp number +910000000000 of Saraswati Vidya Mandir has used 80% of its daily limit',
      );
      expect(composeOutside(withParams({ owner: name }), 'EMAIL', 'hi').subject).toBe(
        'सरस्वती विद्या मंदिर के WhatsApp नंबर +910000000000 की रोज़ की लिमिट 80% इस्तेमाल हो गई',
      );
    });

    it("should name the institute whose share of the platform's number was reached", () => {
      const share = withParams({ shareOf: name, sent: 80, cap: 100 });

      expect(composeOutside(share, 'EMAIL', 'en')).toEqual({
        subject: 'Saraswati Vidya Mandir has used 80% of its daily WhatsApp share',
        body: "Saraswati Vidya Mandir sent 80 messages through the platform's WhatsApp number +910000000000 in the last 24 hours; its share is 100. At the limit, ordinary messages are skipped and critical ones wait. First check why this institute is sending so much. If the share, one setting for every institute, is too low, raise instituteDailyCap with adminUpdateMessagingSender in the admin API. Messages older than 24 hours leave the count by themselves. Each level is reported once a day.",
      });
      expect(composeOutside(share, 'EMAIL', 'hi')).toEqual({
        subject: 'सरस्वती विद्या मंदिर ने WhatsApp की अपनी रोज़ की लिमिट का 80% इस्तेमाल कर लिया',
        body: 'सरस्वती विद्या मंदिर ने पिछले 24 घंटों में प्लेटफ़ॉर्म के WhatsApp नंबर +910000000000 से 80 मैसेज भेजे; इस संस्थान की लिमिट 100 है। लिमिट पूरी होने पर साधारण मैसेज नहीं जाएँगे, और ज़रूरी मैसेज रुककर जाएँगे। पहले देखें कि यह संस्थान इतने मैसेज क्यों भेज रहा है। ज़रूरत हो, तो एडमिन API में adminUpdateMessagingSender से instituteDailyCap बढ़ाएँ; यह लिमिट हर संस्थान के लिए एक ही है। 24 घंटे से पुराने मैसेज अपने आप गिनती से हट जाते हैं। हर स्तर का मैसेज दिन में एक बार आता है।',
      });
    });

    it('should say at 100% that messages are held now', () => {
      expect(composeOutside(withParams(full), 'EMAIL', 'en').body).toContain(
        'Ordinary messages are now skipped, and critical ones wait.',
      );
      expect(composeOutside(withParams(full), 'EMAIL', 'hi').body).toContain(
        'अब साधारण मैसेज नहीं जा रहे',
      );
    });

    it('should go by email and in the app only, so it needs no messaging sender', () => {
      expect(channelsOf(REGULAR_TYPES.MESSAGING_SENDER_USAGE.flow)).toEqual(['EMAIL']);
    });
  });

  describe('messages the provider never confirmed', () => {
    const codes = SAMPLES.MESSAGING_DELIVERIES_UNCONFIRMED;

    it('should say what happened to which number, who it affects, what to do first and when it ends', () => {
      expect(composeOutside(codes, 'EMAIL', 'en')).toEqual({
        subject:
          "1,200 sign-in code WhatsApp messages from the platform's WhatsApp number +910000000000 were not confirmed delivered",
        body: "In the last 24 hours the provider accepted 1,200 sign-in code messages from the platform's WhatsApp number +910000000000 and never reported them delivered or failed. The people these codes were for have most likely not received them, so they cannot sign in by code; signing in with a password still works. First open Monitoring in the admin portal and read this number's delivery checks and last failure code. Then check, in the provider's console, the number's quality, its messaging limit, the payment method and the approval of this kind of template. The count drops by itself when reports arrive or the messages are older than 24 hours. This is reported once a day for each number and kind of message.",
      });
      const hindi = composeOutside(codes, 'EMAIL', 'hi');
      expect(hindi.subject).toBe(
        'प्लेटफ़ॉर्म के WhatsApp नंबर +910000000000 के 1,200 साइन इन कोड वाले WhatsApp मैसेज की डिलीवरी कन्फ़र्म नहीं हुई',
      );
      expect(hindi.body).toContain('पासवर्ड से साइन इन चलता रहेगा');
      expect(hindi.body).toContain('मॉनिटरिंग पेज');
    });

    it("should name the institute of an institute's own number and the kind of message", () => {
      const alerts: RegularMessage<'MESSAGING_DELIVERIES_UNCONFIRMED'> = {
        type: 'MESSAGING_DELIVERIES_UNCONFIRMED',
        params: {
          ...codes.params,
          owner: { en: 'Saraswati Vidya Mandir', hi: 'सरस्वती विद्या मंदिर' },
          category: 'UTILITY',
          count: 3,
        },
      };

      expect(composeOutside(alerts, 'EMAIL', 'en').subject).toBe(
        '3 alert WhatsApp messages from the WhatsApp number +910000000000 of Saraswati Vidya Mandir were not confirmed delivered',
      );
      expect(composeOutside(alerts, 'EMAIL', 'en').body).toContain(
        'The people these messages were for have most likely not received them.',
      );
    });

    it('should go by email and in the app only, so it does not depend on the sender it is about', () => {
      expect(channelsOf(REGULAR_TYPES.MESSAGING_DELIVERIES_UNCONFIRMED.flow)).toEqual(['EMAIL']);
      expect(composeInApp(codes).data).toEqual({ senderId: 'sender-1', path: '/admin/monitoring' });
    });
  });

  it('should say which institute moved, what stays, and whom to contact', () => {
    const sample = SAMPLES.RESELLER_DELETED;

    expect(composeInApp(sample)).toEqual({
      title: {
        en: 'Saraswati Vidya Mandir is now managed directly by Campilot',
        hi: 'सरस्वती विद्या मंदिर को अब Campilot सीधे सँभालता है',
      },
      body: {
        en: 'Saraswati Vidya Mandir is no longer with Sunrise Partners; Campilot now manages it directly. Nothing changes for your staff, students and guardians: accounts, data and sign-in stay the same. You do not need to do anything. For help or billing questions, contact Campilot support instead of Sunrise Partners. This message is sent once.',
        hi: 'सरस्वती विद्या मंदिर अब Sunrise Partners के साथ नहीं है; अब Campilot इसे सीधे सँभालता है। आपके स्टाफ़, स्टूडेंट और गार्जियन के लिए कुछ नहीं बदलता: अकाउंट, डेटा और साइन-इन वही रहेंगे। आपको कुछ नहीं करना है। मदद या बिलिंग के सवाल के लिए अब Sunrise Partners की जगह Campilot सपोर्ट से संपर्क करें। यह मैसेज एक बार भेजा जाता है।',
      },
      data: { resellerId: 'reseller-1', path: '/institute/billing' },
    });
    expect(channelsOf(REGULAR_TYPES.RESELLER_DELETED.flow)).toEqual(['EMAIL', 'PUSH']);
  });

  it('should summarise several absences in one digest', () => {
    const items = [
      SAMPLES.ATTENDANCE_ABSENT.params,
      { ...SAMPLES.ATTENDANCE_ABSENT.params, status: 'LATE' as const },
    ];

    expect(composeDigest({ type: 'ATTENDANCE_ABSENT', items }, 'EMAIL', 'en')).toEqual({
      subject: 'Attendance alerts: 1 absence, 1 late arrival',
      body: '2 attendance alerts were recorded today.',
    });
    expect(composeDigest({ type: 'ATTENDANCE_ABSENT', items }, 'EMAIL', 'hi')).toEqual({
      subject: 'अटेंडेंस नोटिफ़िकेशन: 1 ऐब्सेंट, 1 देर',
      body: 'आज अटेंडेंस के 2 नोटिफ़िकेशन दर्ज हुए।',
    });
    expect(composeDigest({ type: 'ATTENDANCE_ABSENT', items }, 'PUSH', 'hi')).toEqual({
      subject: 'अटेंडेंस नोटिफ़िकेशन',
      body: 'आज अटेंडेंस के 2 नोटिफ़िकेशन दर्ज हुए।',
    });
  });

  it('should count absences in the plural in a digest of absences only', () => {
    const items = [SAMPLES.ATTENDANCE_ABSENT.params, SAMPLES.ATTENDANCE_ABSENT.params];

    expect(composeDigest({ type: 'ATTENDANCE_ABSENT', items }, 'EMAIL', 'en').subject).toBe(
      'Attendance alerts: 2 absences',
    );
  });

  it('should word a leave decision for a guardian with the name and dates, never the id', () => {
    const sample = SAMPLES.LEAVE_DECIDED;

    expect(composeInApp(sample)).toEqual({
      title: { en: "Ishaan Kapoor's leave was approved", hi: 'Ishaan Kapoor की छुट्टी अप्रूव हुई' },
      body: {
        en: "Ishaan Kapoor's leave application from 24 November 2026 to 26 November 2026 has been approved.",
        hi: 'Ishaan Kapoor का 24 नवंबर 2026 से 26 नवंबर 2026 तक का छुट्टी ऐप्लिकेशन अप्रूव कर दिया गया है।',
      },
      data: { leaveId: 'leave-1', path: '/institute/leave' },
    });
  });

  it('should word a one-day leave decision for the applicant', () => {
    const message: RegularMessage<'LEAVE_DECIDED'> = {
      type: 'LEAVE_DECIDED',
      params: {
        ...SAMPLES.LEAVE_DECIDED.params,
        audience: 'applicant',
        status: 'REJECTED',
        endDate: '2026-11-24',
      },
    };

    expect(composeOutside(message, 'EMAIL', 'en')).toEqual({
      subject: 'Your leave was rejected',
      body: 'Your leave application for 24 November 2026 has been rejected.',
    });
    expect(composeOutside(message, 'EMAIL', 'hi')).toEqual({
      subject: 'आपकी छुट्टी रिजेक्ट हुई',
      body: 'आपका 24 नवंबर 2026 का छुट्टी ऐप्लिकेशन रिजेक्ट कर दिया गया है।',
    });
  });

  it('should word a leave decision without name or dates when the event has none', () => {
    const message: RegularMessage<'LEAVE_DECIDED'> = {
      type: 'LEAVE_DECIDED',
      params: {
        leaveId: '01a202dc-0000-7000-8000-000000000001',
        status: 'REJECTED',
        audience: 'guardian',
        applicantName: null,
        startDate: null,
        endDate: null,
      },
    };

    expect(composeInApp(message)).toEqual({
      title: { en: "Your ward's leave was rejected", hi: 'आपके बच्चे की छुट्टी रिजेक्ट हुई' },
      body: {
        en: "Your ward's leave application has been rejected.",
        hi: 'आपके बच्चे का छुट्टी ऐप्लिकेशन रिजेक्ट कर दिया गया है।',
      },
      data: { leaveId: '01a202dc-0000-7000-8000-000000000001', path: '/institute/leave' },
    });
  });

  it('should refuse a digest for a type that declares none', () => {
    expect(() =>
      composeDigest({ type: 'FEE_REMINDER', items: [SAMPLES.FEE_REMINDER.params] }, 'EMAIL', 'en'),
    ).toThrow('Notification type FEE_REMINDER has no digest');
  });

  it('should word a sign-in with a 12-hour clock in English and a 24-hour clock in Hindi', () => {
    expect(composeInApp(SAMPLES.AUTH_LOGIN)).toEqual({
      title: { en: 'New sign-in to your account', hi: 'आपके अकाउंट में नया साइन-इन' },
      body: {
        en: "A new sign-in was detected from IP 203.0.113.7 at 22 Nov 2026, 6:17 pm. If this wasn't you, secure your account immediately.",
        hi: '22 नव॰ 2026, 18:17 पर IP 203.0.113.7 से नया साइन-इन हुआ। यदि यह आप नहीं थे, तो तुरंत अपना अकाउंट सुरक्षित करें।',
      },
      data: { path: '/institute/account' },
    });
  });

  it('should word a new-device email with the same clocks', () => {
    const sample = SAMPLES.AUTH_NEW_DEVICE;

    expect(composeOutside(sample, 'EMAIL', 'en')).toEqual({
      subject: 'New device sign-in',
      body: "Your account was accessed from a new device at 10 Apr 2026, 10:00 am (IP: 203.0.113.7). If this wasn't you, secure your account.",
    });
    expect(composeOutside(sample, 'EMAIL', 'hi')).toEqual({
      subject: 'नए डिवाइस से साइन-इन',
      body: '10 अप्रैल 2026, 10:00 पर एक नए डिवाइस से आपके अकाउंट में साइन-इन हुआ (IP: 203.0.113.7)। अगर यह आपने नहीं किया, तो अपना अकाउंट सुरक्षित करें।',
    });
  });

  it('should keep the sign-in alert in the app and the other security alerts on their channels', () => {
    const channels = (key: RegularTypeKey) => channelsOf(REGULAR_TYPES[key].flow);

    expect(channels('AUTH_LOGIN')).toEqual([]);
    expect(channels('AUTH_PASSWORD_RESET')).toEqual(['PUSH', 'EMAIL', 'WHATSAPP']);
    expect(channels('AUTH_NEW_DEVICE')).toEqual(['PUSH', 'EMAIL', 'WHATSAPP']);
    expect(channels('AUTH_ACCOUNT_LOCKED')).toEqual(['PUSH', 'EMAIL']);
    expect(channels('AUTH_SESSION_REVOKED')).toEqual(['PUSH', 'EMAIL']);
  });

  it('should send a security alert on every channel at once, waiting for nothing', () => {
    const steps = (key: RegularTypeKey) =>
      REGULAR_TYPES[key].flow.steps.map((s) =>
        s.kind === 'send' ? [s.channels, s.waitMs] : 'not a send',
      );

    expect(steps('AUTH_NEW_DEVICE')).toEqual([[['PUSH', 'EMAIL', 'WHATSAPP'], null]]);
    expect(steps('AUTH_ACCOUNT_LOCKED')).toEqual([[['PUSH', 'EMAIL'], null]]);
  });

  it('should tell an institute when it will be suspended, why, and what ends it', () => {
    const params = {
      kind: 'suspension-scheduled' as const,
      subscriptionId: 'subscription-1',
      instituteId: 'institute-1',
      instituteName: 'Saraswati Vidya Mandir',
      planName: 'Standard',
      planAmount: 99900,
      planCurrency: 'INR',
      // 00:30 on 15 December in India.
      suspendsAt: '2026-12-14T19:00:00.000Z',
      path: '/institute/billing',
    };

    const en = billingEventType.outsideCopy(params, 'EMAIL', 'en');
    expect(en.subject).toBe('Saraswati Vidya Mandir will be suspended on 15 December 2026');
    expect(en.body).toContain('no subscription plan since its Standard plan ended');
    expect(en.body).toContain('Ask your Campilot partner to assign a plan before that date');
    const hi = billingEventType.outsideCopy(params, 'EMAIL', 'hi');
    expect(hi.subject).toBe('15 दिसंबर 2026 को Saraswati Vidya Mandir सस्पेंड हो जाएगा');
    expect(billingEventType.inAppCopy(params).data).toMatchObject({ path: '/institute/billing' });
  });

  it('should mark only the security alerts, billing events and the sender alerts as critical', () => {
    const critical = Object.values(REGULAR_TYPES)
      .filter((t) => t.critical)
      .map((t) => t.key)
      .sort();

    expect(critical).toEqual([
      'AUTH_ACCOUNT_LOCKED',
      'AUTH_LOGIN',
      'AUTH_NEW_DEVICE',
      'AUTH_PASSWORD_RESET',
      'AUTH_SESSION_REVOKED',
      'BILLING_EVENT',
      'MESSAGING_DELIVERIES_UNCONFIRMED',
      'MESSAGING_SENDER_USAGE',
    ]);
  });
});

describe('secret types', () => {
  it('should send codes and passwords only on their allowed channels', () => {
    expect(SECRET_TYPES.EMAIL_VERIFICATION.channels).toEqual(['EMAIL']);
    expect(SECRET_TYPES.IMPERSONATION_OTP.channels).toEqual(['SMS', 'EMAIL']);
    expect(SECRET_TYPES.USER_WELCOME.channels).toEqual(['EMAIL', 'SMS']);
    expect(SECRET_TYPES.SIGN_IN_CODE.channels).toEqual(['WHATSAPP', 'EMAIL']);
  });

  it('should expose no in-app copy, settings category or digest', () => {
    for (const type of Object.values(SECRET_TYPES)) {
      expect(Object.keys(type).sort()).toEqual(['channels', 'key', 'outsideCopy', 'secret']);
      expect(type.secret).toBe(true);
    }
  });

  it('should put the code into each channel copy in both locales', () => {
    for (const locale of LOCALES) {
      expect(
        composeSecret('EMAIL_VERIFICATION', { code: '482913' }, 'EMAIL', locale).body,
      ).toContain('482913');
      for (const channel of SECRET_TYPES.IMPERSONATION_OTP.channels) {
        expect(
          composeSecret('IMPERSONATION_OTP', { otp: '771204' }, channel, locale).body,
        ).toContain('771204');
      }
    }
  });

  it('should word the sign-in code in both languages with how long it lasts', () => {
    const params = { code: '048213' };

    expect(composeSecret('SIGN_IN_CODE', params, 'WHATSAPP', 'en')).toEqual({
      subject: '',
      body: 'Your Campilot sign-in code is 048213. It is valid for 10 minutes. Do not share it with anyone.',
    });
    expect(composeSecret('SIGN_IN_CODE', params, 'WHATSAPP', 'hi')).toEqual({
      subject: '',
      body: 'आपका Campilot साइन इन कोड 048213 है। यह 10 मिनट तक वैलिड है। इसे किसी के साथ शेयर न करें।',
    });
  });

  it('should e-mail the sign-in code in both languages with its lifetime and a warning', () => {
    const params = { code: '048213' };

    expect(composeSecret('SIGN_IN_CODE', params, 'EMAIL', 'en')).toEqual({
      subject: 'Your Campilot sign-in code',
      body: [
        'Your Campilot sign-in code is 048213.',
        '',
        'It is valid for 10 minutes. Do not share it with anyone, not even Campilot staff.',
        'The same code was also sent to the WhatsApp of your mobile number. Use either one.',
        'If you did not ask for this code, you can ignore this email.',
      ].join('\n'),
    });
    expect(composeSecret('SIGN_IN_CODE', params, 'EMAIL', 'hi')).toEqual({
      subject: 'आपका Campilot साइन इन कोड',
      body: [
        'आपका Campilot साइन इन कोड 048213 है।',
        '',
        'यह 10 मिनट तक वैलिड है। इसे किसी के साथ शेयर न करें, Campilot की टीम के साथ भी नहीं।',
        'यही कोड आपके मोबाइल नंबर के WhatsApp पर भी भेजा गया है। कोई एक इस्तेमाल करें।',
        'अगर आपने यह कोड नहीं माँगा था, तो इस ईमेल को अनदेखा करें।',
      ].join('\n'),
    });
  });

  it('should ask the institute to give the impersonation code to Campilot support', () => {
    const params = { otp: '771204' };

    expect(composeSecret('IMPERSONATION_OTP', params, 'SMS', 'en')).toEqual({
      subject: '',
      body: 'Campilot: Someone from Campilot support has asked to view your institute as one of its users. If you approve, give them this code: 771204. It expires in 5 minutes. If you did not expect this, ignore this message and nothing will happen.',
    });
    expect(composeSecret('IMPERSONATION_OTP', params, 'SMS', 'hi')).toEqual({
      subject: '',
      body: 'Campilot: Campilot सपोर्ट आपके संस्थान को एक यूज़र की तरह देखना चाहता है। अनुमति दें तो उन्हें यह कोड दें: 771204। यह 5 मिनट में समाप्त होगा। अपेक्षा न हो तो अनदेखा करें।',
    });
    expect(composeSecret('IMPERSONATION_OTP', params, 'EMAIL', 'en')).toEqual({
      subject: 'Campilot support asks to view your institute',
      body: [
        'Someone from Campilot support has asked to view your institute as one of its users.',
        '',
        'If you approve, give them this code: 771204',
        'It expires in 5 minutes.',
        '',
        'If you did not expect this, ignore this email and nothing will happen.',
      ].join('\n'),
    });
    expect(composeSecret('IMPERSONATION_OTP', params, 'EMAIL', 'hi')).toEqual({
      subject: 'Campilot सपोर्ट आपके संस्थान को देखने की अनुमति माँग रहा है',
      body: [
        'Campilot सपोर्ट से किसी ने आपके संस्थान को उसके एक यूज़र के रूप में देखने की अनुमति माँगी है।',
        '',
        'यदि आप अनुमति देते हैं, तो उन्हें यह कोड दें: 771204',
        'यह 5 मिनट में समाप्त हो जाएगा।',
        '',
        'यदि आपको इसकी अपेक्षा नहीं थी, तो इस ईमेल को अनदेखा करें, कुछ नहीं होगा।',
      ].join('\n'),
    });
  });

  it('should word the welcome email with the username, temporary password and sign-in page', () => {
    const params = {
      username: 'priya.verma',
      firstName: 'Priya',
      tempPassword: 'Tmp-9xQ2',
      signInUrl: 'https://reseller.roviq.com/login',
      institute: null,
    };

    expect(composeSecret('USER_WELCOME', params, 'EMAIL', 'en')).toEqual({
      subject: 'Welcome to Campilot — your account is ready',
      body: [
        'Hi Priya,',
        '',
        'Your Campilot account has been set up.',
        'Username: priya.verma',
        'Temporary password: Tmp-9xQ2',
        '',
        'Sign in at https://reseller.roviq.com/login. You will be asked to choose your own password the first time.',
      ].join('\n'),
    });
    expect(composeSecret('USER_WELCOME', params, 'SMS', 'hi')).toEqual({
      subject: '',
      body: 'Campilot: खाता तैयार है। यूज़रनेम: priya.verma | अस्थायी पासवर्ड: Tmp-9xQ2। पहली बार लॉग इन करते समय इसे बदलें।',
    });
  });

  it('should name the institute in a welcome it created, with the address in the email only (ROV-315)', () => {
    const params = {
      username: 'staff-0191-ab12',
      firstName: 'Kiran',
      tempPassword: 'Tmp-7kP4',
      signInUrl: 'https://app.roviq.com/login',
      institute: { name: { en: 'Sunrise Public', hi: 'सनराइज़ पब्लिक' } },
    };

    expect(composeSecret('USER_WELCOME', params, 'EMAIL', 'en')).toEqual({
      subject: 'Your Campilot sign-in details for Sunrise Public',
      body: [
        'Hi Kiran,',
        '',
        'Sunrise Public has created a Campilot account for you.',
        'Username: staff-0191-ab12',
        'Temporary password: Tmp-7kP4',
        '',
        'Sign in at https://app.roviq.com/login. You will be asked to choose your own password the first time.',
        'If you did not expect this, contact Sunrise Public.',
      ].join('\n'),
    });
    expect(composeSecret('USER_WELCOME', params, 'EMAIL', 'hi')).toEqual({
      subject: 'सनराइज़ पब्लिक के लिए आपके Campilot साइन-इन विवरण',
      body: [
        'नमस्ते Kiran,',
        '',
        'सनराइज़ पब्लिक ने Campilot पर आपके लिए एक अकाउंट बनाया है।',
        'यूज़रनेम: staff-0191-ab12',
        'अस्थायी पासवर्ड: Tmp-7kP4',
        '',
        'https://app.roviq.com/login पर साइन इन करें। पहली बार साइन इन करते समय आपसे अपना पासवर्ड बनाने को कहा जाएगा।',
        'यदि आपको इसकी अपेक्षा नहीं थी, तो सनराइज़ पब्लिक से संपर्क करें।',
      ].join('\n'),
    });
    expect(composeSecret('USER_WELCOME', params, 'SMS', 'en')).toEqual({
      subject: '',
      body: "Campilot: Sunrise Public created your account. Username: staff-0191-ab12 | Temp password: Tmp-7kP4. Sign in on your institute's Campilot portal or the Campilot app and set your own password.",
    });
    expect(
      composeSecret(
        'USER_WELCOME',
        { ...params, institute: { name: { en: 'Sunrise Public' } } },
        'SMS',
        'hi',
      ).body,
    ).toBe(
      'Campilot: Sunrise Public ने आपका खाता बनाया। यूज़रनेम: staff-0191-ab12, अस्थायी पासवर्ड: Tmp-7kP4। Campilot पर साइन इन कर पासवर्ड बदलें।',
    );
  });
});
