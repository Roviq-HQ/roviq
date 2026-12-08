'use client';

import { createFormHook, createFormHookContexts } from '@tanstack/react-form';
import { useEffect, useRef } from 'react';
import { CheckboxField } from './fields/checkbox-field';
import { DateField } from './fields/date-field';
import { I18nField } from './fields/i18n-field';
import { MoneyField } from './fields/money-field';
import { NumberField } from './fields/number-field';
import { PhoneField } from './fields/phone-field';
import { SelectField } from './fields/select-field';
import { SwitchField } from './fields/switch-field';
import { TextField } from './fields/text-field';
import { TextareaField } from './fields/textarea-field';
import { FORM_ID_ATTRIBUTE, SubmitButton, SubmitError } from './form-components';
import { useFormLocale } from './form-locale';

export const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts();

/**
 * Typed form factory for the Roviq web app.
 *
 * Built on TanStack Form's `createFormHook` so every consumer gets:
 *   - `useAppForm({ defaultValues, validators, onSubmit })`
 *   - typed `<form.AppField>` whose render-prop exposes the registered
 *     field components (`field.TextField`, `field.SelectField`, …)
 *   - typed `<form.AppForm>` for form-level components (`form.SubmitButton`,
 *     `form.SubmitError`)
 *   - `withForm` HOC for splitting large forms into reusable chunks
 *   - `withFieldGroup` HOC for one section reused by several forms, typed by its own values
 *
 * Cascading-select pattern: when one field's value drives another's options
 * (e.g. academicYear → standard → section), subscribe to the parent via
 * `useStore(form.store, (s) => s.values.academicYear)` — render-prop trees
 * cannot read sibling field state directly. The kit deliberately does not
 * abstract this; it is already idiomatic TanStack Form.
 */
const {
  useAppForm: useBaseAppForm,
  withForm,
  withFieldGroup,
} = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {
    CheckboxField,
    DateField,
    I18nField,
    MoneyField,
    NumberField,
    PhoneField,
    SelectField,
    SwitchField,
    TextareaField,
    TextField,
  },
  formComponents: {
    SubmitButton,
    SubmitError,
  },
});

/**
 * After a refused submit, moves focus to the first field showing an error, in page order.
 * The form is found through its `SubmitButton`, which carries the form's id; field ids are only
 * a fallback, since two mounted forms (a page and its dialog) can share a field name. Focus is
 * no guide: Safari does not focus a clicked button.
 * Runs on the next frame: the errors render only once the submit has marked every field touched.
 */
function focusFirstInvalidField(formId: string, fieldNames: string[]): void {
  if (typeof window === 'undefined') return;
  window.requestAnimationFrame(() => {
    const submitButton = Array.from(
      document.querySelectorAll<HTMLButtonElement>(`button[${FORM_ID_ATTRIBUTE}]`),
    ).find((button) => button.getAttribute(FORM_ID_ATTRIBUTE) === formId);
    const root =
      submitButton?.form ??
      fieldNames
        .map((name) => document.getElementById(name))
        .find((el): el is HTMLElement => el !== null)
        ?.closest('form');
    const target = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
    target?.focus();
  });
}

export const useAppForm: typeof useBaseAppForm = (options) => {
  const form = useBaseAppForm({
    ...options,
    onSubmitInvalid: (props) => {
      options.onSubmitInvalid?.(props);
      const fieldMeta = props.formApi.state.fieldMeta as Record<
        string,
        { errors?: ReadonlyArray<unknown> } | undefined
      >;
      focusFirstInvalidField(
        props.formApi.formId,
        Object.keys(fieldMeta).filter((name) => (fieldMeta[name]?.errors?.length ?? 0) > 0),
      );
    },
  });

  // An error is stored as text: after a language switch the validators write it again.
  const locale = useFormLocale();
  const shownIn = useRef(locale);
  useEffect(() => {
    if (shownIn.current === locale) return;
    shownIn.current = locale;
    const { isTouched, submissionAttempts } = form.state;
    if (submissionAttempts > 0) void form.validate('submit');
    else if (isTouched) void form.validate('change');
  }, [locale, form]);

  return form;
};

export { withFieldGroup, withForm };
