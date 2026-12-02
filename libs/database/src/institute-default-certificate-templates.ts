import type { CertificateTemplateField, CertificateTemplateType } from '@roviq/common-types';
import { eq } from 'drizzle-orm';
import type { DrizzleDB } from './providers';
import { certificateTemplates } from './schema/admission/certificate-templates';
import { certificateTemplatesLive } from './schema/live-views';

interface DefaultCertificateTemplate {
  type: CertificateTemplateType;
  name: { en: string; hi: string };
  /** Paragraphs separated by a blank line; facts come only from placeholders. */
  content: string;
  fields: CertificateTemplateField[];
}

const field = (key: string, en: string, hi: string): CertificateTemplateField => ({
  key,
  label: { en, hi },
  required: true,
});

const STUDENT = '{{studentName}}, admission number {{admissionNumber}}';
const PURPOSE = 'This certificate is issued on request for the purpose of {{purpose}}.';

/**
 * The wording a new institute starts with, one template per certificate type except the
 * transfer certificate (its own register) and custom. Every fact is a placeholder Roviq fills
 * or a field the requester types in; the institute edits the wording before it relies on it.
 */
export const DEFAULT_CERTIFICATE_TEMPLATES: readonly DefaultCertificateTemplate[] = [
  {
    type: 'BONAFIDE_CERTIFICATE',
    name: { en: 'Bonafide Certificate', hi: 'बोनाफाइड सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, is a bonafide student of this institute, studying in class {{class}} {{section}} in the academic year {{academicYear}}.`,
      'As per the admission register of this institute, the date of birth of the student is {{dateOfBirth}} ({{dateOfBirthInWords}}).',
      PURPOSE,
    ].join('\n\n'),
    fields: [],
  },
  {
    type: 'CHARACTER_CERTIFICATE',
    name: { en: 'Character Certificate', hi: 'कैरेक्टर सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, has been a student of this institute since {{admissionDate}} and is in class {{class}} in the academic year {{academicYear}}.`,
      'To the best of the knowledge of this institute, nothing has come to its notice that reflects adversely on the character or conduct of the student.',
      PURPOSE,
    ].join('\n\n'),
    fields: [],
  },
  {
    type: 'STUDY_CERTIFICATE',
    name: { en: 'Study Certificate', hi: 'स्टडी सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, was admitted to this institute on {{admissionDate}} and is studying in class {{class}} {{section}} in the academic year {{academicYear}}.`,
      'As per the admission register of this institute, the date of birth of the student is {{dateOfBirth}}.',
      PURPOSE,
    ].join('\n\n'),
    fields: [],
  },
  {
    type: 'DOB_CERTIFICATE',
    name: { en: 'Date of Birth Certificate', hi: 'जन्मतिथि सर्टिफिकेट' },
    content: [
      `This is to certify that, as per the admission register of this institute, the date of birth of ${STUDENT}, is {{dateOfBirth}} ({{dateOfBirthInWords}}).`,
      'Name of father or guardian: {{fatherName}}. Name of mother: {{motherName}}.',
      'The student was admitted on {{admissionDate}} and is in class {{class}} in the academic year {{academicYear}}.',
      PURPOSE,
    ].join('\n\n'),
    fields: [],
  },
  {
    type: 'SCHOOL_LEAVING_CERTIFICATE',
    name: { en: 'Leaving Certificate', hi: 'लीविंग सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, was a student of this institute from {{admissionDate}} to {{dateOfLeaving}}.`,
      'As per the admission register, the date of birth of the student is {{dateOfBirth}} ({{dateOfBirthInWords}}). Name of father or guardian: {{fatherName}}. Name of mother: {{motherName}}.',
      'The student last studied in class {{class}} in the academic year {{academicYear}}. Reason for leaving: {{reasonForLeaving}}.',
      PURPOSE,
    ].join('\n\n'),
    fields: [
      field('dateOfLeaving', 'Date of leaving', 'छोड़ने की तारीख'),
      field('reasonForLeaving', 'Reason for leaving', 'छोड़ने का कारण'),
    ],
  },
  {
    type: 'NO_DUES_CERTIFICATE',
    name: { en: 'No Dues Certificate', hi: 'नो ड्यूज़ सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, of class {{class}} {{section}} in the academic year {{academicYear}}, has no dues outstanding towards this institute on the date of this certificate, as per the records of {{recordsChecked}}.`,
      PURPOSE,
    ].join('\n\n'),
    fields: [field('recordsChecked', 'Records checked', 'किन रिकॉर्ड से जाँचा')],
  },
  {
    type: 'RAILWAY_CONCESSION',
    name: { en: 'Railway Concession Certificate', hi: 'रेलवे कंसेशन सर्टिफिकेट' },
    content: [
      `Certified that ${STUDENT}, date of birth {{dateOfBirth}}, is a bonafide student of this institute, studying in class {{class}} {{section}} in the academic year {{academicYear}}. Name of father or guardian: {{fatherName}}.`,
      'The student intends to travel from {{journeyFrom}} to {{journeyTo}} and back. This certificate is issued to apply for the student concession of Indian Railways, subject to the railway rules on eligibility and validity.',
    ].join('\n\n'),
    fields: [
      field('journeyFrom', 'Journey from (station)', 'यात्रा कहाँ से (स्टेशन)'),
      field('journeyTo', 'Journey to (station)', 'यात्रा कहाँ तक (स्टेशन)'),
    ],
  },
  {
    type: 'ATTENDANCE_CERTIFICATE',
    name: { en: 'Attendance Certificate', hi: 'अटेंडेंस सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, is a student of class {{class}} {{section}} of this institute in the academic year {{academicYear}}.`,
      'As per the attendance records of this institute for the academic year {{academicYear}}, up to the date of this certificate, the student was present on {{presentDays}} of {{workingDays}} working days ({{attendancePercentage}}).',
      PURPOSE,
    ].join('\n\n'),
    fields: [],
  },
  {
    type: 'CONDUCT_CERTIFICATE',
    name: { en: 'Conduct Certificate', hi: 'कंडक्ट सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, has been a student of this institute since {{admissionDate}} and is in class {{class}} in the academic year {{academicYear}}.`,
      'The conduct of the student during this period has been {{conduct}}.',
      PURPOSE,
    ].join('\n\n'),
    fields: [field('conduct', 'Conduct (for example: good)', 'कंडक्ट (जैसे: अच्छा)')],
  },
  {
    type: 'SPORTS_CERTIFICATE',
    name: { en: 'Sports Certificate', hi: 'स्पोर्ट्स सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, a student of class {{class}} {{section}} of this institute, took part in {{eventName}} held on {{eventDate}}.`,
      'Result: {{achievement}}.',
    ].join('\n\n'),
    fields: [
      field('eventName', 'Event', 'इवेंट'),
      field('eventDate', 'Event date', 'इवेंट की तारीख'),
      field('achievement', 'Result (for example: first position)', 'रिज़ल्ट (जैसे: फर्स्ट पोज़िशन)'),
    ],
  },
  {
    type: 'MERIT_CERTIFICATE',
    name: { en: 'Merit Certificate', hi: 'मेरिट सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, a student of class {{class}} {{section}} in the academic year {{academicYear}}, secured {{achievement}} in {{examination}}.`,
      'The institute appreciates the effort of the student.',
    ].join('\n\n'),
    fields: [
      field('achievement', 'Achievement (for example: first position)', 'उपलब्धि (जैसे: फर्स्ट पोज़िशन)'),
      field('examination', 'Examination', 'एग्ज़ाम'),
    ],
  },
  {
    type: 'PROVISIONAL_CERTIFICATE',
    name: { en: 'Provisional Certificate', hi: 'प्रोविजनल सर्टिफिकेट' },
    content: [
      `This is to certify that ${STUDENT}, a student of this institute, appeared in the {{examination}} conducted by {{board}} in {{examSession}} under roll number {{boardRollNumber}}. The result declared is {{result}}.`,
      'This certificate is provisional. It is valid until the original certificate issued by the board is received.',
    ].join('\n\n'),
    fields: [
      field('examination', 'Examination', 'एग्ज़ाम'),
      field('board', 'Board', 'बोर्ड'),
      field('examSession', 'Exam month and year', 'एग्ज़ाम का महीना और साल'),
      field('boardRollNumber', 'Board roll number', 'बोर्ड रोल नंबर'),
      field('result', 'Result', 'रिज़ल्ट'),
    ],
  },
];

/**
 * Creates the default template of every type the institute has no live template of. Safe to
 * run again: a type the institute already has is left alone, edited or not.
 */
export async function createDefaultCertificateTemplates(
  tx: DrizzleDB,
  tenantId: string,
  actorId: string,
): Promise<number> {
  const existing = await tx
    .select({ type: certificateTemplatesLive.type })
    .from(certificateTemplatesLive)
    .where(eq(certificateTemplatesLive.tenantId, tenantId));
  const have = new Set(existing.map((row) => row.type));
  const missing = DEFAULT_CERTIFICATE_TEMPLATES.filter((t) => !have.has(t.type));
  if (missing.length === 0) return 0;
  await tx.insert(certificateTemplates).values(
    missing.map((t) => ({
      tenantId,
      type: t.type,
      name: t.name,
      templateContent: t.content,
      fieldsSchema: { fields: t.fields },
      approvalChain: [],
      createdBy: actorId,
      updatedBy: actorId,
    })),
  );
  return missing.length;
}
