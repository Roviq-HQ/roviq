import {
  ATTENDANCE_TYPE_VALUES,
  createAddressSchema,
  TC_CLEARANCE_DEPARTMENT_VALUES,
} from '@roviq/common-types';
import { buildI18nTextSchema } from '@roviq/i18n';
import type { useTranslations } from 'next-intl';
import { z } from 'zod';

type SettingsTranslator = ReturnType<typeof useTranslations<'instituteSettings'>>;

const LABEL_MAX = 50;

// ── Phone schema (camelCase — matches Drizzle InstitutePhone / GraphQL InstitutePhoneInput) ──

const labelSchema = (t: SettingsTranslator) =>
  z
    .string()
    .max(LABEL_MAX, t('validation.labelTooLong', { max: LABEL_MAX }))
    .default('');

const phoneSchema = (t: SettingsTranslator) =>
  z.object({
    countryCode: z.string().default('+91'),
    number: z.string().regex(/^\d{10}$/, t('validation.phoneDigits')),
    isPrimary: z.boolean().default(false),
    isWhatsappEnabled: z.boolean().default(false),
    label: labelSchema(t),
  });

// ── Email schema ──

const emailSchema = (t: SettingsTranslator) =>
  z.object({
    address: z.string().email(t('validation.emailInvalid')),
    isPrimary: z.boolean().default(false),
    label: labelSchema(t),
  });

// ── Contact schema with cross-field validation ──

const contactSchema = (t: SettingsTranslator) =>
  z
    .object({
      phones: z.array(phoneSchema(t)).min(1, t('validation.phoneRequired')),
      emails: z.array(emailSchema(t)).default([]),
    })
    .superRefine((data, ctx) => {
      const primaryCount = data.phones.filter((p) => p.isPrimary).length;
      if (primaryCount === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('validation.primaryPhoneMissing'),
          path: ['phones'],
        });
      }
      if (primaryCount > 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('validation.primaryPhoneMany'),
          path: ['phones'],
        });
      }
      if (!data.phones.some((p) => p.isWhatsappEnabled)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('validation.whatsappMissing'),
          path: ['phones'],
        });
      }
    });

// ── Institute Info form schema ──

export const buildInstituteInfoSchema = (t: SettingsTranslator, defaultLocale: string) =>
  z.object({
    name: buildI18nTextSchema(t('validation.nameRequired'), defaultLocale),
    // code is read-only in the UI — included so form state tracks it but never submitted
    code: z.string().max(50).optional(),
    contact: contactSchema(t),
    // camelCase (postalCode) — matches Drizzle/GraphQL contract
    address: createAddressSchema({
      line1Required: t('validation.addressLine1Required'),
      cityRequired: t('validation.addressCityRequired'),
      districtRequired: t('validation.addressDistrictRequired'),
      stateRequired: t('validation.addressStateRequired'),
      postalCodeInvalid: t('validation.addressPostalCodeInvalid'),
      latitudeRange: t('validation.addressLatitudeRange'),
      longitudeRange: t('validation.addressLongitudeRange'),
    }),
    timezone: z.string().optional(),
    currency: z.string().length(3).optional(),
    version: z.number().int(),
  });

export type InstituteInfoFormValues = z.infer<ReturnType<typeof buildInstituteInfoSchema>>;

// ── Hex color validation ──

const hexColorSchema = (t: SettingsTranslator) =>
  z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, t('validation.colorInvalid'))
    .optional()
    .or(z.literal(''));

// ── Branding form schema ──

// An image field: undefined keeps the saved image, null removes it, an id replaces it.
const brandingImageSchema = z.string().uuid().nullable().optional();

export const buildInstituteBrandingSchema = (t: SettingsTranslator) =>
  z.object({
    logoFileId: brandingImageSchema,
    faviconFileId: brandingImageSchema,
    primaryColor: hexColorSchema(t),
    secondaryColor: hexColorSchema(t),
    themeIdentifier: z.string().optional(),
    coverImageFileId: brandingImageSchema,
  });

export type InstituteBrandingFormValues = z.infer<ReturnType<typeof buildInstituteBrandingSchema>>;

// ── Shift schema ──

const shiftSchema = (t: SettingsTranslator) =>
  z.object({
    name: z.string().min(1, t('validation.shiftNameRequired')),
    start: z.string().min(1, t('validation.shiftStartRequired')),
    end: z.string().min(1, t('validation.shiftEndRequired')),
  });

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

// ── Term schema with date-order validation ──

const termSchema = (t: SettingsTranslator) =>
  z
    .object({
      label: z.string().min(1, t('validation.termNameRequired')),
      startDate: z
        .string()
        .min(1, t('validation.termStartRequired'))
        .regex(ISO_DATE_REGEX, t('validation.dateInvalid')),
      endDate: z
        .string()
        .min(1, t('validation.termEndRequired'))
        .regex(ISO_DATE_REGEX, t('validation.dateInvalid')),
    })
    .superRefine((data, ctx) => {
      if (data.startDate && data.endDate && data.endDate <= data.startDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('validation.termEndBeforeStart'),
          path: ['endDate'],
        });
      }
    });

// ── Section strength norms schema ──

const sectionStrengthNormsSchema = (t: SettingsTranslator) =>
  z
    .object({
      optimal: z.number().int(t('validation.wholeNumber')).min(1, t('validation.atLeastOne')),
      hardMax: z.number().int(t('validation.wholeNumber')).min(1, t('validation.atLeastOne')),
      exemptionAllowed: z.boolean().default(false),
    })
    .superRefine((data, ctx) => {
      if (data.hardMax < data.optimal) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('validation.hardMaxBelowOptimal'),
          path: ['hardMax'],
        });
      }
    });

// ── Config form schema ──

export const buildInstituteConfigSchema = (t: SettingsTranslator) =>
  z.object({
    attendanceType: z.enum(ATTENDANCE_TYPE_VALUES).optional(),
    openingTime: z.string().optional(),
    closingTime: z.string().optional(),
    shifts: z.array(shiftSchema(t)).default([]),
    termStructure: z.array(termSchema(t)).default([]),
    sectionStrengthNorms: sectionStrengthNormsSchema(t),
    tcClearanceDepartments: z.array(z.enum(TC_CLEARANCE_DEPARTMENT_VALUES)),
  });

export type InstituteConfigFormValues = z.infer<ReturnType<typeof buildInstituteConfigSchema>>;
