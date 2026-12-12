import { MessageTemplateCategory, type NotificationChannel } from '@roviq/common-types';
import { buttonPathOf, nameList } from '../delivery/whatsapp/template-variables.ts';
import {
  cleanVariable,
  renderTemplate,
  type WhatsAppTemplate,
} from '../delivery/whatsapp/whatsapp-template.ts';
import type { TypeTemplates } from '../delivery/whatsapp/whatsapp-templates.ts';
import { formatCalendarDate } from './calendar-date.ts';
import { guardianAlertFlow } from './flow.ts';
import {
  type Locale,
  localized,
  type OutsideCopy,
  type RegularNotificationType,
} from './notification-type.ts';

export interface AttendanceAbsentParams {
  sessionId: string;
  /** Student membership id. */
  studentId: string;
  studentName: string | null;
  status: 'ABSENT' | 'LATE';
  markedAt: string;
  /** `YYYY-MM-DD` of the session; the copy leaves the date out without it. */
  sessionDate: string | null;
  sectionName: string | null;
  standardName: string | null;
}

const ATTENDANCE_PATH = '/institute/attendance';

function statusWord(status: AttendanceAbsentParams['status'], locale: Locale): string {
  if (locale === 'hi') return status === 'LATE' ? 'लेट' : 'ऐब्सेंट';
  return status === 'LATE' ? 'late' : 'absent';
}

/** "Class 5-A" like the section's display label, or the section alone. */
function sectionLabel(p: AttendanceAbsentParams, locale: Locale): string | null {
  if (!p.sectionName) return null;
  if (p.standardName) return `${p.standardName}-${p.sectionName}`;
  return locale === 'hi' ? `सेक्शन ${p.sectionName}` : `Section ${p.sectionName}`;
}

function ward(p: AttendanceAbsentParams, locale: Locale): string {
  const who =
    locale === 'hi'
      ? p.studentName
        ? `आपके बच्चे ${p.studentName}`
        : 'आपके बच्चे'
      : p.studentName
        ? `Your ward ${p.studentName}`
        : 'Your ward';
  const section = sectionLabel(p, locale);
  return section ? `${who} (${section})` : who;
}

function single(p: AttendanceAbsentParams, locale: Locale): string {
  const date = formatCalendarDate(p.sessionDate, locale);
  if (locale === 'hi') {
    const marked = `${ward(p, locale)} को ${statusWord(p.status, locale)} दर्ज किया गया।`;
    return date ? `${date} को ${marked}` : marked;
  }
  const marked = `${ward(p, locale)} was marked ${statusWord(p.status, locale)}`;
  return date ? `${marked} on ${date}.` : `${marked}.`;
}

function singleSubject(p: AttendanceAbsentParams, locale: Locale): string {
  if (locale === 'hi') {
    const who = p.studentName ?? 'आपका बच्चा';
    return `अटेंडेंस नोटिफ़िकेशन: ${who} ${p.status === 'LATE' ? 'लेट' : 'ऐब्सेंट'}`;
  }
  const who = p.studentName ?? 'your ward';
  return `Attendance alert: ${who} was ${p.status === 'LATE' ? 'late' : 'absent'}`;
}

function digestSubject(items: readonly AttendanceAbsentParams[], locale: Locale): string {
  const late = items.filter((p) => p.status === 'LATE').length;
  const absent = items.length - late;
  if (locale === 'hi') {
    const parts = [absent > 0 ? `${absent} ऐब्सेंट` : null, late > 0 ? `${late} देर` : null];
    return `अटेंडेंस नोटिफ़िकेशन: ${parts.filter(Boolean).join(', ')}`;
  }
  const parts = [
    absent > 0 ? `${absent} ${absent === 1 ? 'absence' : 'absences'}` : null,
    late > 0 ? `${late} ${late === 1 ? 'late arrival' : 'late arrivals'}` : null,
  ];
  return `Attendance alerts: ${parts.filter(Boolean).join(', ')}`;
}

const WARD: Record<Locale, string> = { en: 'your ward', hi: 'आपके बच्चे' };
const VIEW_ATTENDANCE: Record<Locale, string> = { en: 'View attendance', hi: 'अटेंडेंस देखें' };

const ATTENDANCE_EXAMPLE: AttendanceAbsentParams = {
  sessionId: 'session-1',
  studentId: 'membership-student-1',
  studentName: 'Aarav Sharma',
  status: 'ABSENT',
  markedAt: '2026-11-22T03:35:00.000Z',
  sessionDate: '2026-11-22',
  sectionName: 'A',
  standardName: 'Class 5',
};

const whatsappSingle: WhatsAppTemplate<AttendanceAbsentParams> = {
  // v3: everyday Hindi, and a last line about this mark instead of an invitation to open the app.
  name: 'attendance_absent_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: 'Attendance update for {{1}} in {{2}}: marked {{3}} on {{4}}. Please contact the institute if this is not correct.',
    hi: 'अटेंडेंस अपडेट: {{1}} को, {{2}} में, {{3}} मार्क किया गया, तारीख {{4}}। अगर यह सही नहीं है, तो संस्थान से संपर्क करें।',
  },
  variables: (p, locale) => [
    cleanVariable(p.studentName ?? '', WARD[locale]),
    cleanVariable(sectionLabel(p, locale) ?? '', locale === 'hi' ? 'अपनी क्लास' : 'their class'),
    statusWord(p.status, locale),
    cleanVariable(
      formatCalendarDate(p.sessionDate, locale) ?? '',
      locale === 'hi' ? 'आज' : 'today',
    ),
  ],
  buttonPath: () => buttonPathOf(ATTENDANCE_PATH),
  buttonLabel: VIEW_ATTENDANCE,
  example: ATTENDANCE_EXAMPLE,
};

const whatsappDigest: WhatsAppTemplate<readonly AttendanceAbsentParams[]> = {
  name: 'attendance_absent_digest_v3',
  category: MessageTemplateCategory.UTILITY,
  body: {
    en: 'Attendance summary for {{1}}: today {{2}} absent and {{3}} late marks were recorded. Please contact the institute if any of them is not correct.',
    hi: 'अटेंडेंस अपडेट, {{1}}: आज {{2}} ऐब्सेंट और {{3}} लेट मार्क लगे। अगर इनमें से कोई सही नहीं है, तो संस्थान से संपर्क करें।',
  },
  variables: (items, locale) => {
    const late = items.filter((p) => p.status === 'LATE').length;
    return [
      nameList(
        items.map((p) => p.studentName),
        locale === 'hi' ? 'आपका बच्चा' : 'your ward',
        locale,
      ),
      String(items.length - late),
      String(late),
    ];
  },
  buttonPath: () => buttonPathOf(ATTENDANCE_PATH),
  buttonLabel: VIEW_ATTENDANCE,
  example: [
    ATTENDANCE_EXAMPLE,
    { ...ATTENDANCE_EXAMPLE, studentName: 'Diya Sharma', status: 'LATE' },
  ],
};

export const attendanceAbsentWhatsApp: TypeTemplates<AttendanceAbsentParams> = {
  single: whatsappSingle,
  digest: whatsappDigest,
};

function summary(
  items: readonly AttendanceAbsentParams[],
  channel: NotificationChannel,
  locale: Locale,
): OutsideCopy {
  const [first] = items;
  const one = items.length === 1 && first ? first : null;
  if (channel === 'WHATSAPP') {
    return {
      subject: locale === 'hi' ? 'अटेंडेंस नोटिफ़िकेशन' : 'Attendance Alert',
      body: one
        ? renderTemplate(whatsappSingle.body[locale], whatsappSingle.variables(one, locale))
        : renderTemplate(whatsappDigest.body[locale], whatsappDigest.variables(items, locale)),
    };
  }
  const body = one
    ? single(one, locale)
    : locale === 'hi'
      ? `आज अटेंडेंस के ${items.length} नोटिफ़िकेशन दर्ज हुए।`
      : `${items.length} attendance alerts were recorded today.`;
  if (channel === 'EMAIL') {
    return { subject: one ? singleSubject(one, locale) : digestSubject(items, locale), body };
  }
  return { subject: locale === 'hi' ? 'अटेंडेंस नोटिफ़िकेशन' : 'Attendance Alert', body };
}

/**
 * One alert per session, student and status, however often the entry is re-marked. The event key:
 * each guardian's in-app row adds their user id to it.
 */
export function attendanceAbsentDedupeKey(
  p: Pick<AttendanceAbsentParams, 'sessionId' | 'studentId' | 'status'>,
): string {
  return `attendance:${p.sessionId}:${p.studentId}:${p.status}`;
}

export const attendanceAbsentType: RegularNotificationType<AttendanceAbsentParams> = {
  key: 'ATTENDANCE_ABSENT',
  secret: false,
  settingsCategory: 'ATTENDANCE',
  critical: false,
  flow: guardianAlertFlow(),
  digest: { defaultCron: '0 18 * * *', summaryCopy: summary },
  inAppCopy: (p) => ({
    title: localized((l) =>
      p.status === 'LATE'
        ? l === 'hi'
          ? 'लेट आने का नोटिफ़िकेशन'
          : 'Late arrival recorded'
        : l === 'hi'
          ? 'ऐब्सेंट दर्ज'
          : 'Absence recorded',
    ),
    body: localized((l) =>
      l === 'hi'
        ? `${single(p, l)} यदि यह सही नहीं है तो कृपया संस्थान से संपर्क करें।`
        : `${single(p, l)} Please contact the institute if this is incorrect.`,
    ),
    data: { sessionId: p.sessionId, studentId: p.studentId, path: ATTENDANCE_PATH },
  }),
  outsideCopy: (p, channel, locale) => summary([p], channel, locale),
};
