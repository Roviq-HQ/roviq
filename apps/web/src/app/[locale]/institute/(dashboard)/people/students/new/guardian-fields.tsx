'use client';

import { GUARDIAN_RELATIONSHIP_VALUES } from '@roviq/common-types';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  fieldErrorMessages,
  I18nField,
  useAbility,
  withForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useStore } from '@tanstack/react-form';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { GuardianPicker } from '../guardian-picker';
import { emptyStudentForm, GUARDIAN_MODES } from './student-form';

const { instituteStudents } = testIds;
const PICKER_ID = 'student-guardian-picker';

/** The student's first guardian: none, a new person, or one already in the institute. */
export const GuardianFields = withForm({
  defaultValues: emptyStudentForm(''),
  render: function GuardianFields({ form }) {
    const t = useTranslations('students');
    const mode = useStore(form.store, (state) => state.values.guardian.mode);
    // The search lists the institute's guardians, which `listGuardians` refuses without this.
    const mayFindGuardian = useAbility().can('read', 'Guardian');
    const modes = mayFindGuardian
      ? GUARDIAN_MODES
      : GUARDIAN_MODES.filter((value) => value !== 'EXISTING');

    React.useEffect(() => {
      if (!mayFindGuardian && mode === 'EXISTING') form.setFieldValue('guardian.mode', 'NONE');
    }, [form, mayFindGuardian, mode]);

    return (
      <FieldSet>
        <FieldLegend>{t('new.sections.guardian')}</FieldLegend>
        <FieldGroup>
          <form.AppField name="guardian.mode">
            {(field) => (
              <field.SelectField
                label={t('new.fields.guardian')}
                description={t(`new.guardianModeDescriptions.${mode}`)}
                options={modes.map((value) => ({
                  value,
                  label: t(`new.guardianModes.${value}`),
                }))}
                optional={false}
                testId={instituteStudents.newGuardianModeSelect}
              />
            )}
          </form.AppField>

          {mode === 'EXISTING' && (
            <form.AppField name="guardian.existing">
              {(field) => {
                const errors = fieldErrorMessages(field);
                const invalid = errors.length > 0;
                const errorId = `${PICKER_ID}-error`;
                return (
                  <Field data-invalid={invalid || undefined}>
                    <FieldLabel htmlFor={PICKER_ID}>{t('new.fields.existingGuardian')}</FieldLabel>
                    <GuardianPicker
                      id={PICKER_ID}
                      value={field.state.value}
                      onChange={(guardian) => field.handleChange(guardian)}
                      invalid={invalid}
                      describedBy={invalid ? errorId : undefined}
                      testId={instituteStudents.newGuardianPicker}
                    />
                    <FieldDescription>
                      {t('new.fieldDescriptions.existingGuardian')}
                    </FieldDescription>
                    {invalid && (
                      <FieldError
                        id={errorId}
                        data-testid={instituteStudents.newGuardianPickerError}
                        errors={errors}
                      />
                    )}
                  </Field>
                );
              }}
            </form.AppField>
          )}

          {mode === 'NEW' && (
            <>
              <I18nField
                form={form}
                name="guardian.firstName"
                label={t('new.fields.guardianFirstName')}
                testId={instituteStudents.newGuardianFirstName}
              />
              <I18nField
                form={form}
                name="guardian.lastName"
                label={t('new.fields.guardianLastName')}
                testId={instituteStudents.newGuardianLastName}
              />
              <form.AppField name="guardian.phone">
                {(field) => (
                  <field.PhoneField
                    label={t('new.fields.guardianPhone')}
                    description={t('new.fieldDescriptions.phoneFormat')}
                    placeholder={t('new.placeholders.phone')}
                    testId={instituteStudents.newGuardianPhoneInput}
                  />
                )}
              </form.AppField>
              <form.AppField name="guardian.email">
                {(field) => (
                  <field.TextField
                    label={t('new.fields.guardianEmail')}
                    description={t('new.fieldDescriptions.guardianSignIn')}
                    type="email"
                    testId={instituteStudents.newGuardianEmailInput}
                  />
                )}
              </form.AppField>
            </>
          )}

          {mode !== 'NONE' && (
            <>
              <form.AppField name="guardian.relationship">
                {(field) => (
                  <field.SelectField
                    label={t('new.fields.guardianRelationship')}
                    options={GUARDIAN_RELATIONSHIP_VALUES.map((value) => ({
                      value,
                      label: t(`detail.guardians.relationships.${value}`),
                    }))}
                    placeholder={t('new.placeholders.guardianRelationship')}
                    optional={false}
                    testId={instituteStudents.newGuardianRelationshipSelect}
                  />
                )}
              </form.AppField>
              <form.AppField name="guardian.isPrimaryContact">
                {(field) => (
                  <field.CheckboxField
                    label={t('new.fields.guardianIsPrimary')}
                    description={t('new.fieldDescriptions.guardianIsPrimary')}
                    testId={instituteStudents.newGuardianPrimaryCheckbox}
                  />
                )}
              </form.AppField>
            </>
          )}
        </FieldGroup>
      </FieldSet>
    );
  },
});
