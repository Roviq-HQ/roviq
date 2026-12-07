import { type AbstractIntlMessages, createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../../../../../../../../messages/en/instituteSettings.json';
import messagesHi from '../../../../../../../../messages/hi/instituteSettings.json';
import {
  buildInstituteBrandingSchema,
  buildInstituteConfigSchema,
  buildInstituteInfoSchema,
  type InstituteBrandingFormValues,
  type InstituteConfigFormValues,
  type InstituteInfoFormValues,
} from '../schemas';

// Untyped bundles, as `useTranslations` sees them in the app, so the builders accept the translator.
const bundleEn: AbstractIntlMessages = { instituteSettings: messages };
const bundleHi: AbstractIntlMessages = { instituteSettings: messagesHi };
const t = createTranslator({ locale: 'en', messages: bundleEn, namespace: 'instituteSettings' });
// Typed from the JSON, to spell out the messages the tests expect.
const expected = createTranslator({
  locale: 'en',
  messages: { instituteSettings: messages },
  namespace: 'instituteSettings',
});
const v = messages.validation;
const instituteBrandingSchema = buildInstituteBrandingSchema(t);
const instituteConfigSchema = buildInstituteConfigSchema(t);

const PHONE = {
  countryCode: '+91',
  number: '9876543210',
  isPrimary: true,
  isWhatsappEnabled: true,
  label: 'Office',
};

const INFO: InstituteInfoFormValues = {
  name: { en: 'Saraswati Vidya Mandir', hi: 'सरस्वती विद्या मंदिर' },
  code: 'SVM-1',
  contact: { phones: [PHONE], emails: [] },
  address: {
    line1: '12 MG Road',
    line2: '',
    line3: '',
    city: 'Gurgaon',
    district: 'Gurgaon',
    state: 'HARYANA',
    postalCode: '122001',
    country: 'IN',
  },
  currency: 'INR',
  version: 3,
};

// An institute whose default language is Hindi needs the name in English and Hindi.
const infoSchema = buildInstituteInfoSchema(t, 'hi');

/** The messages the info schema gives for a value, keyed by the field path. */
function infoIssues(change: (info: InstituteInfoFormValues) => InstituteInfoFormValues) {
  return issues(infoSchema.safeParse(change(structuredClone(INFO))));
}

function issues(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  return (result.error?.issues ?? []).map((issue) => [issue.path.join('.'), issue.message]);
}

const withPhones = (phones: (typeof PHONE)[]) => (info: InstituteInfoFormValues) => ({
  ...info,
  contact: { ...info.contact, phones },
});

describe('institute info schema', () => {
  it('accepts a complete institute', () => {
    expect(infoIssues((info) => info)).toEqual([]);
  });

  it('asks for the name in English and in the institute’s default language', () => {
    expect(infoIssues((info) => ({ ...info, name: { en: 'Saraswati', hi: ' ' } }))).toEqual([
      ['name.hi', v.nameRequired],
    ]);
  });

  it.each([
    ['code', (info: InstituteInfoFormValues) => ({ ...info, code: 'C'.repeat(50) }), true],
    ['code', (info: InstituteInfoFormValues) => ({ ...info, code: 'C'.repeat(51) }), false],
    ['currency', (info: InstituteInfoFormValues) => ({ ...info, currency: 'INR' }), true],
    ['currency', (info: InstituteInfoFormValues) => ({ ...info, currency: 'RS' }), false],
    ['version', (info: InstituteInfoFormValues) => ({ ...info, version: 0 }), true],
    ['version', (info: InstituteInfoFormValues) => ({ ...info, version: 1.5 }), false],
  ] as const)('checks the %s (%#)', (path, change, accepted) => {
    const found = infoIssues(change);
    if (accepted) expect(found).toEqual([]);
    else expect(found.map(([at]) => at)).toEqual([path]);
  });

  it('checks the address with the shared address rules, in the institute settings words', () => {
    const address = (change: Partial<InstituteInfoFormValues['address']>) =>
      infoIssues((info) => ({ ...info, address: { ...info.address, ...change } }));
    expect(address({ line1: '' })).toEqual([['address.line1', v.addressLine1Required]]);
    expect(address({ city: '' })).toEqual([['address.city', v.addressCityRequired]]);
    expect(address({ district: '' })).toEqual([['address.district', v.addressDistrictRequired]]);
    expect(address({ state: '' })).toEqual([['address.state', v.addressStateRequired]]);
    expect(address({ postalCode: '12345' })).toEqual([
      ['address.postalCode', v.addressPostalCodeInvalid],
    ]);
    expect(address({ coordinates: { lat: 91, lng: 0 } })).toEqual([
      ['address.coordinates.lat', v.addressLatitudeRange],
    ]);
    expect(address({ coordinates: { lat: 0, lng: -181 } })).toEqual([
      ['address.coordinates.lng', v.addressLongitudeRange],
    ]);
  });

  it.each([
    ['a ten-digit number', '9876543210', []],
    ['a short number', '98765', [['contact.phones.0.number', v.phoneDigits]]],
    ['a number with letters', '98765abcde', [['contact.phones.0.number', v.phoneDigits]]],
  ])('phone: %s', (_case, number, expected) => {
    expect(infoIssues(withPhones([{ ...PHONE, number }]))).toEqual(expected);
  });

  it('phone label: up to 50 characters', () => {
    expect(infoIssues(withPhones([{ ...PHONE, label: 'L'.repeat(50) }]))).toEqual([]);
    expect(infoIssues(withPhones([{ ...PHONE, label: 'L'.repeat(51) }]))).toEqual([
      ['contact.phones.0.label', expected('validation.labelTooLong', { max: 50 })],
    ]);
  });

  it('asks for at least one phone', () => {
    expect(infoIssues(withPhones([]))).toContainEqual(['contact.phones', v.phoneRequired]);
  });

  it('asks for exactly one primary phone', () => {
    const second = { ...PHONE, number: '9000000001', isWhatsappEnabled: false };
    expect(infoIssues(withPhones([PHONE, { ...second, isPrimary: false }]))).toEqual([]);
    expect(infoIssues(withPhones([{ ...PHONE, isPrimary: false }]))).toEqual([
      ['contact.phones', v.primaryPhoneMissing],
    ]);
    expect(infoIssues(withPhones([PHONE, second]))).toEqual([
      ['contact.phones', v.primaryPhoneMany],
    ]);
  });

  it('asks for a phone on WhatsApp', () => {
    expect(infoIssues(withPhones([{ ...PHONE, isWhatsappEnabled: false }]))).toEqual([
      ['contact.phones', v.whatsappMissing],
    ]);
  });

  it('e-mail: a real address, label up to 50 characters', () => {
    const withEmail =
      (address: string, label = '') =>
      (info: InstituteInfoFormValues) => ({
        ...info,
        contact: { ...info.contact, emails: [{ address, isPrimary: true, label }] },
      });
    expect(infoIssues(withEmail('office@saraswati.test', 'L'.repeat(50)))).toEqual([]);
    expect(infoIssues(withEmail('office@'))).toEqual([
      ['contact.emails.0.address', v.emailInvalid],
    ]);
    expect(infoIssues(withEmail('office@saraswati.test', 'L'.repeat(51)))).toEqual([
      ['contact.emails.0.label', expected('validation.labelTooLong', { max: 50 })],
    ]);
  });
});

describe('institute branding schema', () => {
  const branding = (values: Partial<InstituteBrandingFormValues>) =>
    issues(instituteBrandingSchema.safeParse(values));

  it.each(['primaryColor', 'secondaryColor'] as const)(
    '%s: a six-digit hex colour or empty',
    (key) => {
      expect(branding({ [key]: '#1A2b3C' })).toEqual([]);
      expect(branding({ [key]: '' })).toEqual([]);
      expect(branding({ [key]: '#FFF' })).toEqual([[key, v.colorInvalid]]);
    },
  );

  it.each(['logoFileId', 'faviconFileId', 'coverImageFileId'] as const)(
    '%s: keeps (undefined), removes (null) or replaces (a file id)',
    (key) => {
      expect(branding({ [key]: undefined })).toEqual([]);
      expect(branding({ [key]: null })).toEqual([]);
      expect(branding({ [key]: '01a20000-0000-7000-8000-000000000001' })).toEqual([]);
      expect(branding({ [key]: 'logo.png' }).map(([at]) => at)).toEqual([key]);
    },
  );
});

describe('institute config schema', () => {
  const CONFIG: InstituteConfigFormValues = {
    attendanceType: 'DAILY',
    shifts: [{ name: 'Morning', start: '07:30', end: '13:00' }],
    termStructure: [{ label: 'Term 1', startDate: '2026-04-01', endDate: '2026-09-30' }],
    sectionStrengthNorms: { optimal: 40, hardMax: 45, exemptionAllowed: false },
    tcClearanceDepartments: ['ACCOUNTS', 'LIBRARY'],
  };
  const config = (change: Partial<InstituteConfigFormValues>) =>
    issues(instituteConfigSchema.safeParse({ ...CONFIG, ...change }));

  it('accepts a complete configuration', () => {
    expect(config({})).toEqual([]);
  });

  it('attendance type: one of the known types', () => {
    expect(config({ attendanceType: 'LECTURE_WISE' })).toEqual([]);
    expect(
      config({ attendanceType: 'HOURLY' as InstituteConfigFormValues['attendanceType'] }).map(
        ([at]) => at,
      ),
    ).toEqual(['attendanceType']);
  });

  it.each([
    ['name', v.shiftNameRequired],
    ['start', v.shiftStartRequired],
    ['end', v.shiftEndRequired],
  ] as const)('shift: asks for the %s', (key, message) => {
    expect(config({ shifts: [{ ...CONFIG.shifts[0], [key]: '' }] })).toEqual([
      [`shifts.0.${key}`, message],
    ]);
  });

  it('term: asks for a name', () => {
    expect(config({ termStructure: [{ ...CONFIG.termStructure[0], label: '' }] })).toEqual([
      ['termStructure.0.label', v.termNameRequired],
    ]);
  });

  it.each([
    ['startDate', '', v.termStartRequired],
    ['startDate', '01/04/2026', v.dateInvalid],
    ['endDate', '', v.termEndRequired],
    ['endDate', '30/09/2026', v.dateInvalid],
  ] as const)('term: refuses %s "%s"', (key, value, message) => {
    expect(
      config({ termStructure: [{ ...CONFIG.termStructure[0], [key]: value }] }),
    ).toContainEqual([`termStructure.0.${key}`, message]);
  });

  it('term: ends after it starts', () => {
    const term = CONFIG.termStructure[0];
    expect(config({ termStructure: [{ ...term, endDate: term.startDate }] })).toEqual([
      ['termStructure.0.endDate', v.termEndBeforeStart],
    ]);
  });

  it('section strength: whole numbers from 1, hard maximum not below optimal', () => {
    const norms = (optimal: number, hardMax: number) =>
      config({ sectionStrengthNorms: { optimal, hardMax, exemptionAllowed: false } });
    expect(norms(1, 1)).toEqual([]);
    expect(norms(0, 45)).toContainEqual(['sectionStrengthNorms.optimal', v.atLeastOne]);
    expect(norms(40, 0)).toContainEqual(['sectionStrengthNorms.hardMax', v.atLeastOne]);
    expect(norms(40.5, 45)).toEqual([['sectionStrengthNorms.optimal', v.wholeNumber]]);
    expect(norms(40, 39)).toEqual([['sectionStrengthNorms.hardMax', v.hardMaxBelowOptimal]]);
  });

  it('section strength: exemptions default to not allowed', () => {
    const result = instituteConfigSchema.parse({
      ...CONFIG,
      sectionStrengthNorms: { optimal: 40, hardMax: 45 },
    });
    expect(result.sectionStrengthNorms.exemptionAllowed).toBe(false);
  });
});

describe('messages in the reader’s language', () => {
  it('gives the Hindi message to a Hindi reader', () => {
    const hi = createTranslator({
      locale: 'hi',
      messages: bundleHi,
      namespace: 'instituteSettings',
    });
    const result = buildInstituteInfoSchema(hi, 'en').safeParse({
      ...INFO,
      contact: { phones: [{ ...PHONE, number: '98765' }], emails: [] },
    });
    expect(issues(result)).toEqual([
      ['contact.phones.0.number', messagesHi.validation.phoneDigits],
    ]);
  });
});
