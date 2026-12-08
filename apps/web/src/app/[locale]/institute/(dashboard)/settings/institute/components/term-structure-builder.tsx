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

export interface TermStructureBuilderProps {
  form: FormHost<Pick<InstituteConfigFormValues, 'termStructure'>>;
}

export function TermStructureBuilder({ form }: TermStructureBuilderProps) {
  const t = useTranslations('instituteSettings.config');

  return (
    <form.Field name="termStructure" mode="array">
      {(arrayField: AnyFieldApi) => (
        <div className="space-y-3">
          {(arrayField.state.value as ReadonlyArray<unknown>).map((_, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: array order is the only stable identity for these rows.
              key={index}
              className="grid grid-cols-[1fr_auto_auto_auto] items-end gap-2 rounded-lg border p-3"
            >
              <form.Field name={`termStructure[${index}].label`}>
                {(field: AnyFieldApi) => {
                  const errors = fieldErrorMessages(field);
                  const invalid = errors.length > 0;
                  const value = typeof field.state.value === 'string' ? field.state.value : '';
                  return (
                    <Field data-invalid={invalid || undefined}>
                      <FieldLabel htmlFor={field.name} className="text-xs">
                        {t('termLabel')}
                      </FieldLabel>
                      <Input
                        id={field.name}
                        name={field.name}
                        value={value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        onBlur={field.handleBlur}
                        placeholder={t('termLabelPlaceholder')}
                        aria-invalid={invalid || undefined}
                        aria-describedby={fieldErrorId(field.name, invalid)}
                      />
                      {invalid && <FieldError id={`${field.name}-error`} errors={errors} />}
                    </Field>
                  );
                }}
              </form.Field>

              <form.Field name={`termStructure[${index}].startDate`}>
                {(field: AnyFieldApi) => {
                  const errors = fieldErrorMessages(field);
                  const invalid = errors.length > 0;
                  const value = typeof field.state.value === 'string' ? field.state.value : '';
                  return (
                    <Field data-invalid={invalid || undefined}>
                      <FieldLabel htmlFor={field.name} className="text-xs">
                        {t('termStartDate')}
                      </FieldLabel>
                      <Input
                        id={field.name}
                        name={field.name}
                        type="date"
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

              <form.Field name={`termStructure[${index}].endDate`}>
                {(field: AnyFieldApi) => {
                  const errors = fieldErrorMessages(field);
                  const invalid = errors.length > 0;
                  const value = typeof field.state.value === 'string' ? field.state.value : '';
                  return (
                    <Field data-invalid={invalid || undefined}>
                      <FieldLabel htmlFor={field.name} className="text-xs">
                        {t('termEndDate')}
                      </FieldLabel>
                      <Input
                        id={field.name}
                        name={field.name}
                        type="date"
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
                aria-label={t('removeTerm')}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => arrayField.pushValue({ label: '', startDate: '', endDate: '' })}
          >
            <Plus className="size-4" />
            {t('addTerm')}
          </Button>
        </div>
      )}
    </form.Field>
  );
}
