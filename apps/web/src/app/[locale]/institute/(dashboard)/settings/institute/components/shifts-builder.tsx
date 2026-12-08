'use client';

import {
  Button,
  Field,
  FieldError,
  FieldLabel,
  type FormHost,
  fieldErrorMessages,
  Input,
} from '@roviq/ui';
import type { AnyFieldApi } from '@tanstack/react-form';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { InstituteConfigFormValues } from '../schemas';
import { fieldErrorId } from './field-error-id';

export interface ShiftsBuilderProps {
  form: FormHost<Pick<InstituteConfigFormValues, 'shifts'>>;
}

export function ShiftsBuilder({ form }: ShiftsBuilderProps) {
  const t = useTranslations('instituteSettings.config');

  return (
    <form.Field name="shifts" mode="array">
      {(arrayField: AnyFieldApi) => (
        <div className="space-y-3">
          {(arrayField.state.value as ReadonlyArray<unknown>).map((_, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: array order is the only stable identity for these rows.
              key={index}
              className="grid grid-cols-[1fr_auto_auto_auto] items-end gap-2 rounded-lg border p-3"
            >
              <form.Field name={`shifts[${index}].name`}>
                {(field: AnyFieldApi) => {
                  const errors = fieldErrorMessages(field);
                  const invalid = errors.length > 0;
                  const value = typeof field.state.value === 'string' ? field.state.value : '';
                  return (
                    <Field data-invalid={invalid || undefined}>
                      <FieldLabel htmlFor={field.name} className="text-xs">
                        {t('shiftName')}
                      </FieldLabel>
                      <Input
                        id={field.name}
                        name={field.name}
                        value={value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        onBlur={field.handleBlur}
                        placeholder={t('shiftNamePlaceholder')}
                        aria-invalid={invalid || undefined}
                        aria-describedby={fieldErrorId(field.name, invalid)}
                      />
                      {invalid && <FieldError id={`${field.name}-error`} errors={errors} />}
                    </Field>
                  );
                }}
              </form.Field>

              <form.Field name={`shifts[${index}].start`}>
                {(field: AnyFieldApi) => {
                  const errors = fieldErrorMessages(field);
                  const invalid = errors.length > 0;
                  const value = typeof field.state.value === 'string' ? field.state.value : '';
                  return (
                    <Field data-invalid={invalid || undefined}>
                      <FieldLabel htmlFor={field.name} className="text-xs">
                        {t('shiftStart')}
                      </FieldLabel>
                      <Input
                        id={field.name}
                        name={field.name}
                        type="time"
                        value={value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        onBlur={field.handleBlur}
                        aria-invalid={invalid || undefined}
                        aria-describedby={fieldErrorId(field.name, invalid)}
                      />
                      {invalid && <FieldError id={`${field.name}-error`} errors={errors} />}
                    </Field>
                  );
                }}
              </form.Field>

              <form.Field name={`shifts[${index}].end`}>
                {(field: AnyFieldApi) => {
                  const errors = fieldErrorMessages(field);
                  const invalid = errors.length > 0;
                  const value = typeof field.state.value === 'string' ? field.state.value : '';
                  return (
                    <Field data-invalid={invalid || undefined}>
                      <FieldLabel htmlFor={field.name} className="text-xs">
                        {t('shiftEnd')}
                      </FieldLabel>
                      <Input
                        id={field.name}
                        name={field.name}
                        type="time"
                        value={value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        onBlur={field.handleBlur}
                        aria-invalid={invalid || undefined}
                        aria-describedby={fieldErrorId(field.name, invalid)}
                      />
                      {invalid && <FieldError id={`${field.name}-error`} errors={errors} />}
                    </Field>
                  );
                }}
              </form.Field>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => arrayField.removeValue(index)}
                aria-label={t('removeShift')}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => arrayField.pushValue({ name: '', start: '', end: '' })}
          >
            <Plus className="size-4" />
            {t('addShift')}
          </Button>
        </div>
      )}
    </form.Field>
  );
}
