'use client';

import {
  CERTIFICATE_FIELD_KEY_PATTERN,
  CERTIFICATE_SYSTEM_FIELDS,
  CERTIFICATE_TEMPLATE_TYPE_VALUES,
  type CertificateTemplateType,
  certificateParagraphs,
  certificatePlaceholders,
  isCertificateSystemField,
} from '@roviq/common-types';
import { extractGraphQLErrorCode } from '@roviq/graphql';
import { buildI18nTextSchema, useInstituteLocales, zodValidator } from '@roviq/i18n';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FieldArray,
  FieldGroup,
  FieldLabelWithInfo,
  I18nField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  setFormSubmitError,
  setServerFieldError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useStore } from '@tanstack/react-form';
import { certificateTemplateHelp } from '@web/help/certificates/certificate-template.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { useRoleName } from '@web/hooks/use-role-name';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { z } from 'zod';
import { type CertificateTemplateDetails, useApproverRoles } from '../use-certificate-templates';

const ids = testIds.instituteCertificateTemplates;

/** Every type a template serves; the transfer certificate has its own register. */
export const TEMPLATE_TYPES = CERTIFICATE_TEMPLATE_TYPE_VALUES.filter(
  (type) => type !== 'TRANSFER_CERTIFICATE',
);

const CONTENT_MAX = 10_000;
/** The server's limits for a template name and a field label. */
const NAME_MAX = 200;
const LABEL_MAX = 100;

/** What the preview shows in place of a real student's record. */
const SAMPLE_VALUES: Record<string, string> = {
  studentName: 'Asha Verma',
  firstName: 'Asha',
  lastName: 'Verma',
  fatherName: 'Ramesh Verma',
  motherName: 'Sunita Verma',
  dateOfBirth: '02/04/2015',
  dateOfBirthInWords: 'Two April Two Thousand Fifteen',
  admissionNumber: 'ADM-0042',
  admissionDate: '01/04/2021',
  rollNumber: '12',
  class: 'Class 5',
  section: 'A',
  academicYear: '2026-27',
  workingDays: '180',
  presentDays: '171',
  attendancePercentage: '95.0%',
  instituteName: 'Your institute',
  dateOfIssue: '15/12/2026',
  purpose: 'Scholarship application',
};

interface FieldRow {
  key: string;
  labelEn: string;
  labelHi: string;
  required: boolean;
}

interface StepRow {
  roleId: string;
}

export interface TemplateFormValues {
  type: CertificateTemplateType | '';
  name: Record<string, string>;
  templateContent: string;
  fields: FieldRow[];
  approvalChain: StepRow[];
}

/** What the form sends; the page adds the id and version, or keeps the type. */
export interface TemplateFormOutput {
  type: CertificateTemplateType;
  name: Record<string, string>;
  templateContent: string;
  fields: Array<{ key: string; label: Record<string, string>; required: boolean }>;
  approvalChain: StepRow[];
}

type T = ReturnType<typeof useTranslations<'certificates'>>;

function buildSchema(t: T, defaultLocale: string) {
  const field = z.object({
    key: z.string(),
    labelEn: z.string().trim().min(1, t('templates.form.errors.labelRequired')).max(LABEL_MAX),
    labelHi: z.string().trim().max(LABEL_MAX),
    required: z.boolean(),
  });
  return z
    .object({
      type: z.enum(TEMPLATE_TYPES),
      name: buildI18nTextSchema(t('templates.form.errors.nameRequired'), defaultLocale).refine(
        (name) => Object.values(name).every((text) => text.trim().length <= NAME_MAX),
        t('templates.form.errors.nameTooLong'),
      ),
      templateContent: z
        .string()
        .trim()
        .min(1, t('templates.form.errors.contentRequired'))
        .max(CONTENT_MAX),
      fields: z.array(field).max(20),
      approvalChain: z
        .array(z.object({ roleId: z.string().min(1, t('templates.form.errors.roleRequired')) }))
        .max(5),
    })
    .superRefine((value, ctx) => {
      const seen = new Set<string>();
      value.fields.forEach((row, index) => {
        const path = ['fields', index, 'key'];
        if (!CERTIFICATE_FIELD_KEY_PATTERN.test(row.key)) {
          ctx.addIssue({ code: 'custom', path, message: t('templates.form.errors.keyInvalid') });
        } else if (isCertificateSystemField(row.key)) {
          ctx.addIssue({ code: 'custom', path, message: t('templates.form.errors.keyReserved') });
        } else if (seen.has(row.key)) {
          ctx.addIssue({ code: 'custom', path, message: t('templates.form.errors.keyDuplicate') });
        }
        seen.add(row.key);
      });
      const roles = new Set<string>();
      value.approvalChain.forEach((step, index) => {
        if (step.roleId && roles.has(step.roleId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['approvalChain', index, 'roleId'],
            message: t('templates.form.errors.roleDuplicate'),
          });
        }
        roles.add(step.roleId);
      });
      const unknown = unknownPlaceholders(value.templateContent, value.fields);
      if (unknown.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['templateContent'],
          message: t('templates.form.errors.unknownPlaceholders', { names: unknown.join(', ') }),
        });
      }
    });
}

function unknownPlaceholders(content: string, fields: readonly FieldRow[]): string[] {
  const own = new Set(fields.map((f) => f.key));
  return certificatePlaceholders(content).filter(
    (name) => !isCertificateSystemField(name) && !own.has(name),
  );
}

export function toFormValues(template: CertificateTemplateDetails): TemplateFormValues {
  return {
    type: template.type as CertificateTemplateType,
    name: { en: '', hi: '', ...(template.name as Record<string, string>) },
    templateContent: template.templateContent,
    fields: template.fields.map((f) => {
      const label = f.label as Record<string, string>;
      return { key: f.key, labelEn: label.en ?? '', labelHi: label.hi ?? '', required: f.required };
    }),
    approvalChain: template.approvalChain.map((step) => ({ roleId: step.roleId })),
  };
}

export const EMPTY_TEMPLATE: TemplateFormValues = {
  type: '',
  name: { en: '', hi: '' },
  templateContent: '',
  fields: [],
  approvalChain: [],
};

export function TemplateForm({
  initial,
  typeFixed,
  submitLabel,
  onSubmit,
  aside,
}: {
  initial: TemplateFormValues;
  /** An existing template keeps its type. */
  typeFixed: boolean;
  submitLabel: string;
  onSubmit: (value: TemplateFormOutput) => Promise<void>;
  /** Extra controls beside the submit button, such as activate/deactivate. */
  aside?: React.ReactNode;
}) {
  const t = useTranslations('certificates');
  const errorCopy = useErrorCopy('certificates.templates.errors');
  const roleName = useRoleName();
  const { defaultLocale } = useInstituteLocales();
  const schema = React.useMemo(() => buildSchema(t, defaultLocale), [t, defaultLocale]);
  const { data: rolesData } = useApproverRoles();

  const form = useAppForm({
    defaultValues: initial,
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: async ({ value, formApi }) => {
      const parsed = schema.parse(value);
      try {
        await onSubmit({
          type: parsed.type,
          name: Object.fromEntries(
            Object.entries(parsed.name).filter(([, text]) => text.trim().length > 0),
          ),
          templateContent: parsed.templateContent,
          fields: parsed.fields.map((f) => {
            const label: Record<string, string> = { en: f.labelEn.trim() };
            if (f.labelHi.trim()) label.hi = f.labelHi.trim();
            return { key: f.key, label, required: f.required };
          }),
          approvalChain: parsed.approvalChain,
        });
      } catch (err) {
        // The text has an input of its own; every other refusal shows above the button.
        if (extractGraphQLErrorCode(err) === 'CERTIFICATE_TEMPLATE_UNKNOWN_PLACEHOLDER') {
          setServerFieldError(formApi, 'templateContent', errorCopy(err));
        } else {
          setFormSubmitError(formApi, {
            title: t('templates.form.saveFailed'),
            description: errorCopy(err),
          });
        }
      }
    },
  });

  const content = useStore(form.store, (s) => (s.values as TemplateFormValues).templateContent);
  const fields = useStore(form.store, (s) => (s.values as TemplateFormValues).fields);
  const unknown = unknownPlaceholders(content, fields);
  const preview = React.useMemo(() => {
    const values: Record<string, string> = { ...SAMPLE_VALUES };
    for (const f of fields) if (f.key) values[f.key] = `[${f.labelEn || f.key}]`;
    return certificateParagraphs(content, values);
  }, [content, fields]);

  const insertPlaceholder = (name: string) => {
    // The textarea's id is the field name (TextareaField); the caret is read when inserting.
    const element = document.getElementById('templateContent');
    const textarea = element instanceof HTMLTextAreaElement ? element : null;
    const at = textarea?.selectionStart ?? content.length;
    const end = textarea?.selectionEnd ?? at;
    const token = `{{${name}}}`;
    form.setFieldValue('templateContent', content.slice(0, at) + token + content.slice(end));
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(at + token.length, at + token.length);
    });
  };

  const roleOptions = (rolesData?.certificateApproverRoles ?? []).map((role) => ({
    value: role.id,
    label: roleName(role.name),
  }));
  const typeOptions = TEMPLATE_TYPES.map((type) => ({
    value: type,
    label: t(`types.${type}`),
  }));
  const placeholderOptions = [
    ...CERTIFICATE_SYSTEM_FIELDS.map((name) => ({
      value: name,
      label: t(`other.dialog.fields.${name}`),
    })),
    ...fields
      .filter((f) => CERTIFICATE_FIELD_KEY_PATTERN.test(f.key))
      .map((f) => ({ value: f.key, label: f.labelEn || f.key })),
  ];

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void form.handleSubmit();
      }}
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]"
    >
      <div className="space-y-6">
        <FieldGroup>
          <form.AppField name="type">
            {(field) => (
              <field.SelectField
                label={t('templates.form.type')}
                help={certificateTemplateHelp.type}
                options={typeOptions}
                placeholder={t('templates.form.type')}
                description={typeFixed ? t('templates.form.typeFixed') : undefined}
                disabled={typeFixed}
                optional={false}
                testId={ids.typeSelect}
              />
            )}
          </form.AppField>

          <I18nField form={form} name="name" label={t('templates.form.name')} testId={ids.name} />

          <form.AppField name="templateContent">
            {(field) => (
              <field.TextareaField
                label={t('templates.form.content')}
                help={certificateTemplateHelp.templateContent}
                description={t('templates.form.contentDescription')}
                rows={12}
                maxLength={CONTENT_MAX}
                testId={ids.content}
              />
            )}
          </form.AppField>

          <Select value="" onValueChange={insertPlaceholder}>
            <SelectTrigger
              className="w-full sm:w-72"
              aria-label={t('templates.form.insertPlaceholder')}
              data-testid={ids.insertSelect}
            >
              <SelectValue placeholder={t('templates.form.insertPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {placeholderOptions.map((option) => (
                <SelectItem
                  key={option.value}
                  value={option.value}
                  title={t('templates.form.insertTitle', { name: option.value })}
                >
                  {option.label} <span className="text-muted-foreground">{option.value}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldGroup>

        <section className="space-y-3" aria-labelledby="template-fields-heading">
          <FieldLabelWithInfo help={certificateTemplateHelp.fields}>
            <span id="template-fields-heading">{t('templates.form.fields')}</span>
          </FieldLabelWithInfo>
          <FieldArray<FieldRow> form={form} name="fields">
            {({ rows, push, remove }) => (
              <div className="space-y-3">
                {rows.map((_, index) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id until saved; the index is the form path.
                    key={index}
                    className="grid gap-3 rounded-md border p-3 sm:grid-cols-2"
                  >
                    <form.AppField name={`fields[${index}].key`}>
                      {(field) => (
                        <field.TextField
                          label={t('templates.form.fieldKey')}
                          description={t('templates.form.fieldKeyHint')}
                          testId={ids.fieldKey(index)}
                        />
                      )}
                    </form.AppField>
                    <form.AppField name={`fields[${index}].labelEn`}>
                      {(field) => (
                        <field.TextField
                          label={t('templates.form.fieldLabelEn')}
                          testId={ids.fieldLabelEn(index)}
                        />
                      )}
                    </form.AppField>
                    <form.AppField name={`fields[${index}].labelHi`}>
                      {(field) => (
                        <field.TextField
                          label={t('templates.form.fieldLabelHi')}
                          testId={ids.fieldLabelHi(index)}
                        />
                      )}
                    </form.AppField>
                    <div className="flex items-end justify-between gap-2">
                      <form.AppField name={`fields[${index}].required`}>
                        {(field) => (
                          <field.CheckboxField
                            label={t('templates.form.fieldRequired')}
                            testId={ids.fieldRequired(index)}
                          />
                        )}
                      </form.AppField>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        title={t('templates.form.removeField')}
                        aria-label={t('templates.form.removeField')}
                        onClick={() => remove(index)}
                        data-testid={ids.removeFieldBtn(index)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ))}
                {rows.length < 20 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => push({ key: '', labelEn: '', labelHi: '', required: true })}
                    data-testid={ids.addFieldBtn}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    {t('templates.form.addField')}
                  </Button>
                )}
              </div>
            )}
          </FieldArray>
        </section>

        <section className="space-y-3" aria-labelledby="template-approvals-heading">
          <FieldLabelWithInfo help={certificateTemplateHelp.approvalChain}>
            <span id="template-approvals-heading">{t('templates.form.approvalChain')}</span>
          </FieldLabelWithInfo>
          <FieldArray<StepRow> form={form} name="approvalChain">
            {({ rows, push, remove, move }) => (
              <div className="space-y-3">
                {rows.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t('templates.form.approvalEmpty')}
                  </p>
                )}
                {rows.map((_, index) => (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: the step order is the index.
                    key={index}
                    className="flex flex-wrap items-end gap-2 rounded-md border p-3"
                  >
                    <div className="min-w-56 flex-1">
                      <form.AppField name={`approvalChain[${index}].roleId`}>
                        {(field) => (
                          <field.SelectField
                            label={t('templates.form.stepRole', { number: index + 1 })}
                            options={roleOptions}
                            placeholder={t('templates.form.rolePlaceholder')}
                            optional={false}
                            testId={ids.stepRole(index)}
                          />
                        )}
                      </form.AppField>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      title={t('templates.form.moveUp')}
                      aria-label={t('templates.form.moveUp')}
                      disabled={index === 0}
                      onClick={() => move(index, index - 1)}
                      data-testid={ids.stepUpBtn(index)}
                    >
                      <ArrowUp className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      title={t('templates.form.moveDown')}
                      aria-label={t('templates.form.moveDown')}
                      disabled={index === rows.length - 1}
                      onClick={() => move(index, index + 1)}
                      data-testid={ids.stepDownBtn(index)}
                    >
                      <ArrowDown className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      title={t('templates.form.removeStep')}
                      aria-label={t('templates.form.removeStep')}
                      onClick={() => remove(index)}
                      data-testid={ids.removeStepBtn(index)}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                {rows.length < 5 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => push({ roleId: '' })}
                    data-testid={ids.addStepBtn}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    {t('templates.form.addStep')}
                  </Button>
                )}
              </div>
            )}
          </FieldArray>
        </section>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {aside}
          <form.AppForm>
            <form.SubmitError />
            <form.SubmitButton testId={ids.saveBtn} submittingLabel={t('templates.form.saving')}>
              {submitLabel}
            </form.SubmitButton>
          </form.AppForm>
        </div>
      </div>

      <Card className="h-fit lg:sticky lg:top-4" data-testid={ids.preview}>
        <CardHeader>
          <CardTitle>{t('templates.form.preview')}</CardTitle>
          <CardDescription>{t('templates.form.previewDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm leading-relaxed">
          {unknown.length > 0 && (
            <p className="text-destructive" role="alert" data-testid={ids.unknownPlaceholders}>
              {t('templates.form.errors.unknownPlaceholders', { names: unknown.join(', ') })}
            </p>
          )}
          {preview.map((paragraph, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs are positional text.
            <p key={index}>{paragraph}</p>
          ))}
        </CardContent>
      </Card>
    </form>
  );
}
