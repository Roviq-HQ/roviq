'use client';

import {
  Button,
  Checkbox,
  Field,
  FieldError,
  FieldLabel,
  FieldSet,
  fieldErrorMessages,
  Input,
  Switch,
  withFieldGroup,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { fieldErrorId } from './field-error-id';

/** The contact values of every form with a contact section; a form may hold more. */
interface ContactValues {
  phones?: Array<{
    countryCode?: string;
    number: string;
    isPrimary?: boolean;
    isWhatsappEnabled?: boolean;
    label?: string;
  }>;
  emails?: Array<{ address: string; isPrimary?: boolean; label?: string }>;
}

const NO_CONTACT: ContactValues = { phones: [], emails: [] };

/**
 * Phones and e-mails of an institute, group or reseller:
 * `<ContactBuilder form={form} fields="contact" />`.
 */
export const ContactBuilder = withFieldGroup({
  defaultValues: NO_CONTACT,
  render: function ContactBuilder({ group }) {
    const t = useTranslations('instituteSettings.info');

    function handlePrimaryChange(selectedIndex: number) {
      const count = group.state.values.phones?.length ?? 0;
      for (let i = 0; i < count; i += 1) {
        group.setFieldValue(`phones[${i}].isPrimary`, i === selectedIndex);
      }
    }

    return (
      <div className="space-y-8">
        {/* Phone Numbers */}
        <FieldSet>
          <FieldLabel>{t('phones')}</FieldLabel>
          <group.Field name="phones" mode="array">
            {(arrayField) => {
              const phones = arrayField.state.value as ReadonlyArray<unknown>;
              const arrayErrors = fieldErrorMessages(arrayField);
              return (
                <>
                  {arrayErrors.length > 0 && <FieldError errors={arrayErrors} />}
                  <div className="space-y-3">
                    {phones.map((_, index) => (
                      <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: array order is the only stable identity for these rows.
                        key={index}
                        className="grid grid-cols-[80px_1fr_auto_auto_1fr_auto] items-end gap-2 rounded-lg border p-3"
                      >
                        <group.Field name={`phones[${index}].countryCode`}>
                          {(field) => {
                            const value =
                              typeof field.state.value === 'string' ? field.state.value : '';
                            return (
                              <Field>
                                <FieldLabel htmlFor={field.name} className="text-xs">
                                  {t('countryCode')}
                                </FieldLabel>
                                <Input
                                  id={field.name}
                                  name={field.name}
                                  value={value}
                                  onChange={(e) => field.handleChange(e.target.value)}
                                  onBlur={field.handleBlur}
                                  className="text-center"
                                  readOnly
                                  aria-label={t('countryCode')}
                                />
                              </Field>
                            );
                          }}
                        </group.Field>

                        <group.Field name={`phones[${index}].number`}>
                          {(field) => {
                            const errors = fieldErrorMessages(field);
                            const invalid = errors.length > 0;
                            const value =
                              typeof field.state.value === 'string' ? field.state.value : '';
                            return (
                              <Field data-invalid={invalid || undefined}>
                                <FieldLabel htmlFor={field.name} className="text-xs">
                                  {t('phoneNumber')}
                                </FieldLabel>
                                <Input
                                  id={field.name}
                                  name={field.name}
                                  value={value}
                                  onChange={(e) => field.handleChange(e.target.value)}
                                  onBlur={field.handleBlur}
                                  data-testid={testIds.instituteSettings.contactPhone(index)}
                                  placeholder={t('phonePlaceholder')}
                                  inputMode="numeric"
                                  maxLength={10}
                                  aria-invalid={invalid || undefined}
                                  aria-describedby={fieldErrorId(field.name, invalid)}
                                />
                                {invalid && (
                                  <FieldError id={`${field.name}-error`} errors={errors} />
                                )}
                              </Field>
                            );
                          }}
                        </group.Field>

                        <group.Field name={`phones[${index}].isPrimary`}>
                          {(field) => {
                            const checked = field.state.value === true;
                            return (
                              <Field>
                                <FieldLabel className="text-xs">{t('isPrimary')}</FieldLabel>
                                <div className="flex h-8 items-center">
                                  <Checkbox
                                    checked={checked}
                                    onCheckedChange={() => handlePrimaryChange(index)}
                                    aria-label={t('isPrimary')}
                                  />
                                </div>
                              </Field>
                            );
                          }}
                        </group.Field>

                        <group.Field name={`phones[${index}].isWhatsappEnabled`}>
                          {(field) => {
                            const checked = field.state.value === true;
                            return (
                              <Field>
                                <FieldLabel className="text-xs">
                                  {t('isWhatsappEnabled')}
                                </FieldLabel>
                                <div className="flex h-8 items-center">
                                  <Switch
                                    aria-label={t('isWhatsappEnabled')}
                                    checked={checked}
                                    onCheckedChange={(v) => field.handleChange(v === true)}
                                  />
                                </div>
                              </Field>
                            );
                          }}
                        </group.Field>

                        <group.Field name={`phones[${index}].label`}>
                          {(field) => {
                            const errors = fieldErrorMessages(field);
                            const invalid = errors.length > 0;
                            const value =
                              typeof field.state.value === 'string' ? field.state.value : '';
                            return (
                              <Field data-invalid={invalid || undefined}>
                                <FieldLabel htmlFor={field.name} className="text-xs">
                                  {t('phoneLabel')}
                                </FieldLabel>
                                <Input
                                  id={field.name}
                                  name={field.name}
                                  value={value}
                                  onChange={(e) => field.handleChange(e.target.value)}
                                  onBlur={field.handleBlur}
                                  placeholder={t('phoneLabelPlaceholder')}
                                  aria-invalid={invalid || undefined}
                                  aria-describedby={fieldErrorId(field.name, invalid)}
                                />
                                {invalid && (
                                  <FieldError id={`${field.name}-error`} errors={errors} />
                                )}
                              </Field>
                            );
                          }}
                        </group.Field>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => arrayField.removeValue(index)}
                          aria-label={t('removePhone')}
                          disabled={phones.length <= 1}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    ))}
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      arrayField.pushValue({
                        countryCode: '+91',
                        number: '',
                        isPrimary: phones.length === 0,
                        isWhatsappEnabled: phones.length === 0,
                        label: '',
                      })
                    }
                  >
                    <Plus className="size-4" />
                    {t('addPhone')}
                  </Button>
                </>
              );
            }}
          </group.Field>
        </FieldSet>

        {/* Email Addresses */}
        <FieldSet>
          <FieldLabel>{t('emails')}</FieldLabel>
          <group.Field name="emails" mode="array">
            {(arrayField) => {
              const emails = arrayField.state.value as ReadonlyArray<unknown>;
              return (
                <>
                  <div className="space-y-3">
                    {emails.map((_, index) => (
                      <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: array order is the only stable identity for these rows.
                        key={index}
                        className="grid grid-cols-[1fr_auto_1fr_auto] items-end gap-2 rounded-lg border p-3"
                      >
                        <group.Field name={`emails[${index}].address`}>
                          {(field) => {
                            const errors = fieldErrorMessages(field);
                            const invalid = errors.length > 0;
                            const value =
                              typeof field.state.value === 'string' ? field.state.value : '';
                            return (
                              <Field data-invalid={invalid || undefined}>
                                <FieldLabel htmlFor={field.name} className="text-xs">
                                  {t('emailAddress')}
                                </FieldLabel>
                                <Input
                                  id={field.name}
                                  name={field.name}
                                  value={value}
                                  onChange={(e) => field.handleChange(e.target.value)}
                                  onBlur={field.handleBlur}
                                  data-testid={testIds.instituteSettings.contactEmail(index)}
                                  type="email"
                                  placeholder={t('emailPlaceholder')}
                                  aria-invalid={invalid || undefined}
                                  aria-describedby={fieldErrorId(field.name, invalid)}
                                />
                                {invalid && (
                                  <FieldError id={`${field.name}-error`} errors={errors} />
                                )}
                              </Field>
                            );
                          }}
                        </group.Field>

                        <group.Field name={`emails[${index}].isPrimary`}>
                          {(field) => {
                            const checked = field.state.value === true;
                            return (
                              <Field>
                                <FieldLabel className="text-xs">{t('emailIsPrimary')}</FieldLabel>
                                <div className="flex h-8 items-center">
                                  <Checkbox
                                    checked={checked}
                                    onCheckedChange={(v) => field.handleChange(v === true)}
                                    aria-label={t('emailIsPrimary')}
                                  />
                                </div>
                              </Field>
                            );
                          }}
                        </group.Field>

                        <group.Field name={`emails[${index}].label`}>
                          {(field) => {
                            const errors = fieldErrorMessages(field);
                            const invalid = errors.length > 0;
                            const value =
                              typeof field.state.value === 'string' ? field.state.value : '';
                            return (
                              <Field data-invalid={invalid || undefined}>
                                <FieldLabel htmlFor={field.name} className="text-xs">
                                  {t('emailLabel')}
                                </FieldLabel>
                                <Input
                                  id={field.name}
                                  name={field.name}
                                  value={value}
                                  onChange={(e) => field.handleChange(e.target.value)}
                                  onBlur={field.handleBlur}
                                  placeholder={t('emailLabelPlaceholder')}
                                  aria-invalid={invalid || undefined}
                                  aria-describedby={fieldErrorId(field.name, invalid)}
                                />
                                {invalid && (
                                  <FieldError id={`${field.name}-error`} errors={errors} />
                                )}
                              </Field>
                            );
                          }}
                        </group.Field>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => arrayField.removeValue(index)}
                          aria-label={t('removeEmail')}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    ))}
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      arrayField.pushValue({ address: '', isPrimary: false, label: '' })
                    }
                  >
                    <Plus className="size-4" />
                    {t('addEmail')}
                  </Button>
                </>
              );
            }}
          </group.Field>
        </FieldSet>
      </div>
    );
  },
});
