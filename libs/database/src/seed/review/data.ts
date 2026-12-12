// The made-up institute an app store reviewer signs in to. Every name is plainly fictional and
// no person in it has a phone number; addresses are on the reserved example.com domain.
import { INST1_SUBJECTS } from '../demo/data/index.ts';
import type { StandardDef, SubjectDef, SubjectMapping } from '../demo/data/types.ts';

export const REVIEW_INSTITUTE = {
  name: { en: 'Demo Institute', hi: 'डेमो इंस्टीट्यूट' },
  slug: 'demo-institute-app-review',
  code: 'DEMO-REVIEW',
} as const;

/** Reserved for documentation (RFC 2606): no mail sent there reaches anyone. */
export const REVIEW_EMAIL_DOMAIN = 'example.com';

export const REVIEW_STANDARDS: StandardDef[] = [
  {
    name: 'Class 6',
    order: 6,
    level: 'UPPER_PRIMARY',
    nep: 'MIDDLE',
    sections: ['A', 'B'],
    udise: 6,
  },
  {
    name: 'Class 7',
    order: 7,
    level: 'UPPER_PRIMARY',
    nep: 'MIDDLE',
    sections: ['A', 'B'],
    udise: 7,
  },
];

const SUBJECT_CODES = ['ENG', 'HIN', 'MATH', 'SCI', 'SST'] as const;

export const REVIEW_SUBJECTS: SubjectDef[] = INST1_SUBJECTS.filter((s) =>
  (SUBJECT_CODES as readonly string[]).includes(s.shortName),
);

export const REVIEW_SUBJECT_MAPPINGS: SubjectMapping[] = [
  { orderRange: [6, 7], subjects: [...SUBJECT_CODES] },
];

/** The two subjects the review teacher takes; the open exam is a paper of the first. */
export const REVIEW_TEACHER_SUBJECTS = ['MATH', 'SCI'] as const;

export const STUDENTS_PER_SECTION = 10;

/**
 * Finished class tests before the open unit test, in both of the teacher's subjects with every
 * mark in: exam progress draws a section only from an exam whose marks are all entered.
 */
export const REVIEW_CLASS_TESTS = [
  { name: { en: 'Class Test 1', hi: 'क्लास टेस्ट 1' }, weeksBefore: 6 },
  { name: { en: 'Class Test 2', hi: 'क्लास टेस्ट 2' }, weeksBefore: 3 },
] as const;

/** Out of 25: made up, the same on every run, some students rising and some falling. */
export function reviewClassTestMark(test: number, seat: number, subject: number): number {
  const first = 9 + ((seat * 7 + subject * 3) % 12);
  return test === 0 ? first : first + ((seat + subject) % 5) - 2;
}

export const REVIEW_TEACHER_NAME = {
  firstName: { en: 'Demo', hi: 'डेमो' },
  lastName: { en: 'Teacher', hi: 'टीचर' },
};

/** "Demo Student 6A-01": a name nobody holds, which also says where the student sits. */
export function reviewStudentName(sectionLabel: string, index: number) {
  const seat = `${sectionLabel}-${String(index).padStart(2, '0')}`;
  return {
    firstName: { en: 'Demo', hi: 'डेमो' },
    lastName: { en: `Student ${seat}`, hi: `स्टूडेंट ${seat}` },
  };
}

/** Admission numbers in the series the runtime would issue for these classes. */
export const REVIEW_ADMISSION_NUMBER_CONFIG = {
  format: 'DEMO/{value:04d}',
  year_format: 'YYYY',
  prefixes: {},
  no_prefix_from_class: 1,
} as const;

export const REVIEW_WORKING_DAYS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  // A reviewer may try the app on any day; the timetable rules allow every weekday.
  'SUNDAY',
] as const;

export const REVIEW_PERIODS = [
  { kind: 'PERIOD', label: 'Period 1', startTime: '08:00', endTime: '08:45' },
  { kind: 'PERIOD', label: 'Period 2', startTime: '08:45', endTime: '09:30' },
  { kind: 'PERIOD', label: 'Period 3', startTime: '09:30', endTime: '10:15' },
  { kind: 'BREAK', label: 'Lunch', startTime: '10:15', endTime: '10:45' },
  { kind: 'PERIOD', label: 'Period 4', startTime: '10:45', endTime: '11:30' },
  { kind: 'PERIOD', label: 'Period 5', startTime: '11:30', endTime: '12:15' },
  { kind: 'PERIOD', label: 'Period 6', startTime: '12:15', endTime: '13:00' },
] as const;

/** Past working days with a marked register; today stays open for the reviewer to mark. */
export const MARKED_ATTENDANCE_DAYS = 3;
