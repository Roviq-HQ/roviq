/** A text in each locale the institute uses: `{ en, hi }`. */
type I18nContent = Record<string, string>;

/**
 * Placeholders Roviq fills from its own records when a certificate is requested. A template may
 * use these and its own fields (`CertificateTemplateField`), nothing else.
 */
export const CERTIFICATE_SYSTEM_FIELDS = [
  'studentName',
  'firstName',
  'lastName',
  'fatherName',
  'motherName',
  'dateOfBirth',
  'dateOfBirthInWords',
  'admissionNumber',
  'admissionDate',
  'rollNumber',
  'class',
  'section',
  'academicYear',
  'workingDays',
  'presentDays',
  'attendancePercentage',
  'instituteName',
  'dateOfIssue',
  'purpose',
] as const;

export type CertificateSystemField = (typeof CERTIFICATE_SYSTEM_FIELDS)[number];

/** A value the person requesting the certificate types in, such as the event of a sports award. */
export interface CertificateTemplateField {
  /** camelCase, used in the text as `{{key}}` */
  key: string;
  label: I18nContent;
  required: boolean;
}

/** One sign-off a certificate needs before it is issued, in order. */
export interface CertificateApprovalStep {
  roleId: string;
}

/** A step of a certificate's own approval chain, copied from its template when requested. */
export interface CertificateApprovalRecord {
  roleId: string;
  decision: 'APPROVED' | 'REJECTED' | null;
  /** user id */
  decidedBy: string | null;
  /** ISO timestamp */
  decidedAt: string | null;
  /** Why it was rejected; null otherwise */
  reason: string | null;
}

/** The template as it stood when the certificate was requested; the certificate prints this. */
export interface CertificateTemplateSnapshot {
  name: I18nContent;
  templateContent: string;
  fields: CertificateTemplateField[];
}

export const CERTIFICATE_FIELD_KEY_PATTERN = /^[a-z][a-zA-Z0-9]{0,39}$/;

const PLACEHOLDER = /\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g;

/** Placeholder names in the order they first appear in the text. */
export function certificatePlaceholders(content: string): string[] {
  return [...new Set(Array.from(content.matchAll(PLACEHOLDER), (m) => m[1]))];
}

export function isCertificateSystemField(key: string): key is CertificateSystemField {
  return (CERTIFICATE_SYSTEM_FIELDS as readonly string[]).includes(key);
}

/** Replaces every `{{name}}` with its value; an unknown or empty one becomes `''`. */
export function fillCertificatePlaceholders(
  content: string,
  values: Readonly<Record<string, unknown>>,
): string {
  return content.replace(PLACEHOLDER, (_match, name: string) => {
    const value = values[name];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  });
}

/**
 * The printed paragraphs: markup dropped, placeholders filled, a blank line between
 * paragraphs. The PDF and every preview use this, so the preview shows what is printed.
 */
export function certificateParagraphs(
  content: string,
  values: Readonly<Record<string, unknown>>,
): string[] {
  const text = fillCertificatePlaceholders(
    content.replace(/<\s*(br|\/p|\/div|\/h[1-6])\s*\/?>/gi, '\n\n').replace(/<[^>]*>/g, ''),
    values,
  );
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter((paragraph) => paragraph.length > 0);
}
