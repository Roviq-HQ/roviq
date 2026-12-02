import {
  ADMISSION_TYPE_VALUES,
  CAPACITY_OVERRIDE_REASON_MAX,
  GENDER_VALUES,
  GUARDIAN_RELATIONSHIP_VALUES,
  SOCIAL_CATEGORY_VALUES,
} from '@roviq/common-types';
import { buildI18nTextSchema, dateSchema, emptyStringToUndefined, phoneSchema } from '@roviq/i18n';
import type { useTranslations } from 'next-intl';
import { z } from 'zod';
import type { PickedGuardian } from '../guardian-picker';

type StudentsTranslator = ReturnType<typeof useTranslations<'students'>>;

/** Whether the student gets a guardian now: none, a new person, or one already on file. */
export const GUARDIAN_MODES = ['NONE', 'NEW', 'EXISTING'] as const;
export type GuardianMode = (typeof GUARDIAN_MODES)[number];

/** Every guardian field stays in the form, so changing the choice back loses nothing. */
export interface GuardianFormValues {
  mode: GuardianMode;
  firstName: Record<string, string>;
  lastName: Record<string, string> | undefined;
  phone: string;
  email: string;
  existing: PickedGuardian | null;
  relationship: string | undefined;
  isPrimaryContact: boolean;
}

function guardianSchema(t: StudentsTranslator, defaultLocale: string) {
  const link = {
    relationship: z.enum(GUARDIAN_RELATIONSHIP_VALUES, {
      error: t('new.errors.guardianRelationshipRequired'),
    }),
    isPrimaryContact: z.boolean(),
  };
  return z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('NONE') }),
    z.object({
      mode: z.literal('NEW'),
      firstName: buildI18nTextSchema(t('new.errors.guardianFirstNameRequired'), defaultLocale),
      lastName: buildI18nTextSchema(
        t('new.errors.guardianLastNameRequired'),
        defaultLocale,
      ).optional(),
      phone: emptyStringToUndefined(phoneSchema(t('new.errors.phoneInvalid')).optional()),
      email: emptyStringToUndefined(z.email(t('new.errors.emailInvalid')).optional()),
      ...link,
    }),
    z.object({
      mode: z.literal('EXISTING'),
      existing: z.object(
        { id: z.uuid(), label: z.string() },
        { error: t('new.errors.guardianRequired') },
      ),
      ...link,
    }),
  ]);
}

export function buildSchema(t: StudentsTranslator, defaultLocale: string) {
  return z.object({
    firstName: buildI18nTextSchema(t('new.errors.firstNameRequired'), defaultLocale),
    lastName: buildI18nTextSchema(t('new.errors.lastNameRequired'), defaultLocale).optional(),
    gender: emptyStringToUndefined(z.enum(GENDER_VALUES).optional()),
    dateOfBirth: emptyStringToUndefined(dateSchema(t('new.errors.dateInvalid')).optional()),
    phone: emptyStringToUndefined(phoneSchema(t('new.errors.phoneInvalid')).optional()),
    socialCategory: emptyStringToUndefined(z.enum(SOCIAL_CATEGORY_VALUES).optional()),
    academicYearId: z.uuid({ error: t('new.errors.academicYearRequired') }),
    standardId: z.uuid({ error: t('new.errors.standardRequired') }),
    sectionId: z.uuid({ error: t('new.errors.sectionRequired') }),
    /** Sent only after the server answered that the section is at its hard maximum. */
    overrideReason: z
      .string()
      .trim()
      .max(CAPACITY_OVERRIDE_REASON_MAX, t('new.errors.overrideReasonTooLong')),
    admissionDate: emptyStringToUndefined(dateSchema(t('new.errors.dateInvalid')).optional()),
    admissionType: emptyStringToUndefined(z.enum(ADMISSION_TYPE_VALUES).optional()),
    // Orthogonal to `admissionType` — a transfer or lateral-entry student can
    // still be under the RTE quota, so the API models this as a boolean.
    isRteAdmitted: z.boolean().optional(),
    guardian: guardianSchema(t, defaultLocale),
  });
}

type StudentSchema = ReturnType<typeof buildSchema>;
export type StudentFormValues = Omit<z.input<StudentSchema>, 'guardian'> & {
  guardian: GuardianFormValues;
};

export function emptyStudentForm(academicYearId: string): StudentFormValues {
  return {
    firstName: { en: '' },
    lastName: undefined,
    gender: undefined,
    dateOfBirth: '',
    phone: '',
    socialCategory: undefined,
    academicYearId,
    standardId: '',
    sectionId: '',
    overrideReason: '',
    admissionDate: '',
    admissionType: undefined,
    isRteAdmitted: false,
    guardian: {
      mode: 'NONE',
      firstName: { en: '' },
      lastName: undefined,
      phone: '',
      email: '',
      existing: null,
      relationship: undefined,
      // The first guardian is the one to call, unless the person says otherwise.
      isPrimaryContact: true,
    },
  };
}

/** The guardian as `createStudent` takes it; undefined when none is given. */
export function guardianInput(guardian: z.output<StudentSchema>['guardian']) {
  if (guardian.mode === 'NONE') return undefined;
  const { relationship, isPrimaryContact } = guardian;
  if (guardian.mode === 'EXISTING') {
    return { relationship, isPrimaryContact, guardianProfileId: guardian.existing.id };
  }
  const { firstName, lastName, phone, email } = guardian;
  return { relationship, isPrimaryContact, newGuardian: { firstName, lastName, phone, email } };
}
