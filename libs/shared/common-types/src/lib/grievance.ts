import { z } from 'zod';

/** Days an institute has to answer a grievance, counted from the moment it is raised. */
export const GRIEVANCE_RESPONSE_DAYS = 90;
/** Bounds of the raised text and of the answer; the table holds the same bounds as CHECKs. */
export const GRIEVANCE_DESCRIPTION_MIN_LENGTH = 20;
export const GRIEVANCE_DESCRIPTION_MAX_LENGTH = 2000;
export const GRIEVANCE_RESPONSE_MAX_LENGTH = 2000;
/** Unresolved grievances one member may have at a time. */
export const GRIEVANCE_OPEN_LIMIT = 5;

export const GRIEVANCE_NUMBER_SEQUENCE = 'grv_no';
/** `GRV-000001`: the format the table's CHECK accepts. */
export const GRIEVANCE_NUMBER_PATTERN = /^GRV-[0-9]{6,}$/;

/** A text as it is stored: one kind of line break and no outer white space. */
export function normalizeGrievanceText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

/**
 * Why a raised text or an answer cannot be stored, or null when it can. Expects normalised text.
 * Counts code points, as the table's CHECKs do.
 */
export function grievanceTextProblem(
  text: string,
  bounds: { min: number; max: number },
): 'TOO_SHORT' | 'TOO_LONG' | 'CONTROL_CHARACTERS' | null {
  const length = [...text].length;
  if (length < bounds.min) return 'TOO_SHORT';
  if (length > bounds.max) return 'TOO_LONG';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return 'CONTROL_CHARACTERS';
  return null;
}

const blankToNull = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? null : value;

/**
 * Whom a family contacts about personal data: stored in `institute_configs.grievance_contact`
 * and shown with the privacy notice. A name, and at least one way to reach the person.
 */
export const grievanceContactSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z.preprocess(blankToNull, z.email().max(320).nullable()),
    phone: z.preprocess(
      blankToNull,
      z
        .string()
        .trim()
        .regex(/^\+?[0-9][0-9 -]{5,17}[0-9]$/)
        .nullable(),
    ),
  })
  .refine((contact) => contact.email !== null || contact.phone !== null, {
    path: ['email'],
    message: 'EMAIL_OR_PHONE_REQUIRED',
  });

export type GrievanceContact = z.infer<typeof grievanceContactSchema>;
