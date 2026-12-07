'use client';

import {
  ADMISSION_TYPE_VALUES,
  CAPACITY_OVERRIDE_REASON_MAX,
  GENDER_VALUES,
  SOCIAL_CATEGORY_VALUES,
} from '@roviq/common-types';
import { extractGraphQLErrorCode } from '@roviq/graphql';
import { useI18nField, useInstituteLocales, useRouter, zodValidator } from '@roviq/i18n';
import {
  Button,
  Can,
  DraftBanner,
  FieldGroup,
  FieldLegend,
  FieldSet,
  I18nField,
  Spinner,
  setFormSubmitError,
  setServerFieldError,
  useAbility,
  useAppForm,
  useBreadcrumbOverride,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useStore } from '@tanstack/react-form';
import { studentNewHelp } from '@web/help/students/student-new.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { useFormDraft } from '@web/hooks/use-form-draft';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import {
  type AcademicYearNode,
  useAcademicYearsForStudents,
  useCreateStudent,
  useSectionsForStandard,
  useStandardsForYear,
} from '../use-students';
import { GuardianFields } from './guardian-fields';
import {
  buildSchema,
  emptyStudentForm,
  guardianInput,
  type StudentFormValues,
} from './student-form';

const { instituteStudents } = testIds;
/** A draft stays in the browser: no other person's contact details, no reason given for one answer. */
const NOT_IN_DRAFT = ['guardian', 'overrideReason'] as const;

export default function CreateStudentPage() {
  const t = useTranslations('students');
  const { data: yearsData, loading: yearsLoading } = useAcademicYearsForStudents();

  useBreadcrumbOverride({ new: t('new.title') });

  return (
    <Can I="create" a="Student" passThrough>
      {({ isAllowed: allowed }) =>
        allowed ? (
          yearsLoading ? (
            <div className="flex min-h-[400px] items-center justify-center">
              <Spinner aria-label={t('new.loading')} />
            </div>
          ) : (
            <StudentForm years={yearsData?.academicYears ?? []} />
          )
        ) : (
          <div className="flex min-h-[400px] items-center justify-center">
            <p className="text-muted-foreground">{t('accessDenied')}</p>
          </div>
        )
      }
    </Can>
  );
}

/**
 * Inner form component. Mounted only after the academic years query has
 * resolved, so `activeYear?.id` can be baked into `defaultValues` from the
 * start — TanStack Form's canonical async-initial-values pattern. No
 * post-mount `setFieldValue` hack is needed, which keeps `isDefaultValue`
 * true on an untouched form and prevents the draft hook from persisting an
 * "empty" draft that would spuriously trigger the restore banner on reload.
 */
function StudentForm({ years }: { years: readonly AcademicYearNode[] }) {
  const t = useTranslations('students');
  const errorCopy = useErrorCopy();
  const resolveI18n = useI18nField();
  const router = useRouter();
  const [createStudent] = useCreateStudent();
  const mayAddGuardian = useAbility().can('create', 'Guardian');
  // The section the server answered is at its hard maximum: a reason is asked for that one only.
  const [fullSectionId, setFullSectionId] = React.useState<string | null>(null);

  const { defaultLocale } = useInstituteLocales();
  const schema = React.useMemo(() => buildSchema(t, defaultLocale), [t, defaultLocale]);
  const activeYear = years.find((y) => y.isActive);
  const defaultValues = React.useMemo<StudentFormValues>(
    () => emptyStudentForm(activeYear?.id ?? ''),
    [activeYear?.id],
  );

  const form = useAppForm({
    defaultValues,
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      const parsed = schema.parse(value);
      try {
        const result = await createStudent({
          variables: {
            input: {
              firstName: parsed.firstName,
              lastName: parsed.lastName,
              gender: parsed.gender,
              dateOfBirth: parsed.dateOfBirth,
              phone: parsed.phone,
              socialCategory: parsed.socialCategory,
              academicYearId: parsed.academicYearId,
              standardId: parsed.standardId,
              sectionId: parsed.sectionId,
              overrideReason:
                (fullSectionId === parsed.sectionId && parsed.overrideReason) || undefined,
              admissionDate: parsed.admissionDate,
              admissionType: parsed.admissionType,
              isRteAdmitted: parsed.isRteAdmitted,
              guardian: mayAddGuardian ? guardianInput(parsed.guardian) : undefined,
            },
          },
        });
        toast.success(t('new.success'));
        clearDraft();
        const id = result.data?.createStudent.id;
        router.push(id ? `/people/students/${id}` : '/people/students');
      } catch (err) {
        const code = extractGraphQLErrorCode(err);
        if (code === 'EMAIL_TAKEN') {
          setServerFieldError(form, 'guardian.email', errorCopy(err), {
            alsoClearOnChangeOf: ['guardian.mode'],
          });
          return;
        }
        if (code === 'SECTION_CAPACITY_EXCEEDED') {
          setFullSectionId(parsed.sectionId);
          setServerFieldError(form, 'sectionId', t('new.errors.sectionFull'), {
            alsoClearOnChangeOf: ['overrideReason'],
          });
          return;
        }
        if (code === 'SECTION_EXEMPTIONS_NOT_ALLOWED') {
          setFullSectionId(null);
          setServerFieldError(form, 'sectionId', errorCopy(err));
          return;
        }
        if (code === 'GUARDIAN_NOT_FOUND') {
          setServerFieldError(form, 'guardian.existing', t('new.errors.guardianGone'), {
            alsoClearOnChangeOf: ['guardian.mode'],
          });
          return;
        }
        setFormSubmitError(form, {
          title: t('new.errors.generic'),
          description: errorCopy(err),
        });
      }
    },
  });

  const { hasDraft, restoreDraft, discardDraft, clearDraft } = useFormDraft<StudentFormValues>({
    key: 'students:new',
    form,
    omit: NOT_IN_DRAFT,
  });

  // Without the section on screen, nobody could see or undo what it holds.
  React.useEffect(() => {
    if (!mayAddGuardian) form.setFieldValue('guardian.mode', 'NONE', { dontUpdateMeta: true });
  }, [form, mayAddGuardian]);

  // Cascading-dropdown dependencies — render-prop trees can't read sibling
  // state without `useStore`.
  const academicYearId = useStore(
    form.store,
    (state) => (state.values as StudentFormValues).academicYearId,
  );
  const standardId = useStore(
    form.store,
    (state) => (state.values as StudentFormValues).standardId,
  );
  const sectionId = useStore(form.store, (state) => (state.values as StudentFormValues).sectionId);
  const needsOverride = fullSectionId !== null && fullSectionId === sectionId;

  const { data: standardsData, loading: standardsLoading } = useStandardsForYear(academicYearId);
  const standards = standardsData?.standards ?? [];

  const { data: sectionsData, loading: sectionsLoading } = useSectionsForStandard(standardId);
  const sections = sectionsData?.sections ?? [];

  const handleCancel = () => router.push('/people/students');

  const yearOptions = years.map((y) => ({
    value: y.id,
    label: y.isActive ? `${y.label} (${t('new.active')})` : y.label,
  }));
  const standardOptions = standards.map((s) => ({ value: s.id, label: resolveI18n(s.name) }));
  const sectionOptions = sections.map((s) => ({
    value: s.id,
    label: s.displayLabel ?? resolveI18n(s.name),
  }));
  const genderOptions = GENDER_VALUES.map((g) => ({ value: g, label: t(`new.genders.${g}`) }));
  const socialOptions = SOCIAL_CATEGORY_VALUES.map((c) => ({
    value: c,
    label: t(`new.socialCategories.${c}`),
  }));
  const admissionTypeOptions = ADMISSION_TYPE_VALUES.map((a) => ({
    value: a,
    label: t(`new.admissionTypes.${a}`),
  }));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex items-start justify-between gap-4 print:hidden">
        <div className="space-y-1">
          <h1
            data-testid={instituteStudents.newTitle}
            className="text-2xl font-bold tracking-tight"
          >
            {t('new.title')}
          </h1>
          <p className="text-muted-foreground">{t('new.description')}</p>
        </div>
        <Button
          data-testid={instituteStudents.newBackBtn}
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleCancel}
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t('detail.back')}
        </Button>
      </div>

      <DraftBanner hasDraft={hasDraft} onRestore={restoreDraft} onDiscard={discardDraft} />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void form.handleSubmit();
        }}
        noValidate
        className="space-y-6"
      >
        <FieldSet>
          <FieldLegend>{t('new.sections.personal')}</FieldLegend>
          <FieldGroup>
            <I18nField
              form={form}
              name="firstName"
              label={t('new.fields.firstName')}
              placeholder={t('new.placeholders.firstName')}
              testId="students-new-first-name"
            />
            <I18nField
              form={form}
              name="lastName"
              label={t('new.fields.lastName')}
              placeholder={t('new.placeholders.lastName')}
              testId="students-new-last-name"
            />
            <form.AppField name="gender">
              {(field) => (
                <field.SelectField
                  label={t('new.fields.gender')}
                  options={genderOptions}
                  placeholder={t('new.placeholders.gender')}
                  testId="students-new-gender-select"
                />
              )}
            </form.AppField>
            <form.AppField name="dateOfBirth">
              {(field) => (
                <field.DateField
                  label={t('new.fields.dateOfBirth')}
                  description={t('new.fieldDescriptions.dateFormat')}
                  testId="students-new-date-of-birth-input"
                />
              )}
            </form.AppField>
            <form.AppField name="socialCategory">
              {(field) => (
                <field.SelectField
                  label={t('new.fields.socialCategory')}
                  options={socialOptions}
                  placeholder={t('new.placeholders.socialCategory')}
                  testId="students-new-social-category-select"
                  help={studentNewHelp.socialCategory}
                />
              )}
            </form.AppField>
          </FieldGroup>
        </FieldSet>

        <FieldSet>
          <FieldLegend>{t('new.sections.contact')}</FieldLegend>
          <FieldGroup>
            <form.AppField name="phone">
              {(field) => (
                <field.PhoneField
                  label={t('new.fields.phone')}
                  description={t('new.fieldDescriptions.phoneFormat')}
                  placeholder={t('new.placeholders.phone')}
                  testId="students-new-phone-input"
                />
              )}
            </form.AppField>
          </FieldGroup>
        </FieldSet>

        <FieldSet>
          <FieldLegend>{t('new.sections.admission')}</FieldLegend>
          <FieldGroup>
            <form.AppField
              name="academicYearId"
              listeners={{
                // Field-level `listeners.onChange` is TanStack Form's canonical
                // hook for dependent-field resets — fires only on actual value
                // change, not on initial mount.
                onChange: () => {
                  form.setFieldValue('standardId', '');
                  form.setFieldValue('sectionId', '');
                },
              }}
            >
              {(field) => (
                <field.SelectField
                  label={t('new.fields.academicYear')}
                  options={yearOptions}
                  placeholder={t('new.placeholders.academicYear')}
                  optional={false}
                  testId="students-new-academic-year-select"
                  help={studentNewHelp.academicYear}
                />
              )}
            </form.AppField>
            <form.AppField
              name="standardId"
              listeners={{
                onChange: () => {
                  form.setFieldValue('sectionId', '');
                },
              }}
            >
              {(field) => (
                <field.SelectField
                  label={t('new.fields.standard')}
                  options={standardOptions}
                  placeholder={t('new.placeholders.standard')}
                  disabled={!academicYearId || standardsLoading || standards.length === 0}
                  optional={false}
                  testId="students-new-standard-select"
                />
              )}
            </form.AppField>
            <form.AppField name="sectionId">
              {(field) => (
                <field.SelectField
                  label={t('new.fields.section')}
                  options={sectionOptions}
                  placeholder={t('new.placeholders.section')}
                  disabled={!standardId || sectionsLoading || sections.length === 0}
                  optional={false}
                  testId="students-new-section-select"
                />
              )}
            </form.AppField>
            {needsOverride && (
              <form.AppField name="overrideReason">
                {(field) => (
                  <field.TextareaField
                    label={t('placement.overrideReasonLabel')}
                    description={t('placement.overrideReasonHelp')}
                    rows={2}
                    maxLength={CAPACITY_OVERRIDE_REASON_MAX}
                    testId={instituteStudents.newOverrideReasonInput}
                  />
                )}
              </form.AppField>
            )}
            <form.AppField name="admissionDate">
              {(field) => (
                <field.DateField
                  label={t('new.fields.admissionDate')}
                  description={t('new.fieldDescriptions.dateFormat')}
                  testId="students-new-admission-date-input"
                />
              )}
            </form.AppField>
            <form.AppField name="admissionType">
              {(field) => (
                <field.SelectField
                  label={t('new.fields.admissionType')}
                  options={admissionTypeOptions}
                  placeholder={t('new.placeholders.admissionType')}
                  testId="students-new-admission-type-select"
                  help={studentNewHelp.admissionType}
                />
              )}
            </form.AppField>
            <form.AppField name="isRteAdmitted">
              {(field) => (
                <field.CheckboxField
                  label={t('new.fields.isRteAdmitted')}
                  description={t('new.fieldDescriptions.isRteAdmitted')}
                  testId="students-new-rte-admitted-checkbox"
                />
              )}
            </form.AppField>
          </FieldGroup>
        </FieldSet>

        {mayAddGuardian && <GuardianFields form={form} />}

        <form.AppForm>
          <form.SubmitError />
        </form.AppForm>
        <div className="flex items-center justify-end gap-2 print:hidden">
          <Button
            data-testid={instituteStudents.newCancelBtn}
            type="button"
            variant="outline"
            onClick={handleCancel}
          >
            {t('new.cancel')}
          </Button>
          <form.AppForm>
            <form.SubmitButton
              testId="students-new-submit-btn"
              submittingLabel={t('new.submitting')}
            >
              {t('new.submit')}
            </form.SubmitButton>
          </form.AppForm>
        </div>
      </form>
    </div>
  );
}
