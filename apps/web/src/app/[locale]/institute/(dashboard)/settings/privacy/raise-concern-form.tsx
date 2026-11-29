'use client';

import {
  GRIEVANCE_CATEGORY_VALUES,
  GRIEVANCE_DESCRIPTION_MAX_LENGTH,
  GRIEVANCE_DESCRIPTION_MIN_LENGTH,
  type GrievanceCategory,
  grievanceTextProblem,
  normalizeGrievanceText,
} from '@roviq/common-types';
import { useMutation, useQuery } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import { Button, FieldGroup, setFormSubmitError, useAppForm } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { privacyConcernHelp } from '@web/help/institute-settings/privacy-concern.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { usePersonName } from '@web/hooks/use-person-name';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  CONCERN_MY_PROFILE,
  type ConcernChild,
  GRIEVANCES,
  MY_GRIEVANCES,
  RAISE_GRIEVANCE,
} from './privacy-concern-queries';
import type {
  ConcernMyProfileQuery,
  RaiseGrievanceMutation,
  RaiseGrievanceMutationVariables,
} from './privacy-concern-queries.generated';

const { institutePrivacy } = testIds;
const BOUNDS = {
  min: GRIEVANCE_DESCRIPTION_MIN_LENGTH,
  max: GRIEVANCE_DESCRIPTION_MAX_LENGTH,
};

interface RaiseConcernValues {
  category: GrievanceCategory | undefined;
  studentProfileId: string | undefined;
  description: string;
}

const EMPTY: RaiseConcernValues = {
  category: undefined,
  studentProfileId: undefined,
  description: '',
};

export function RaiseConcernForm({ onClose }: { onClose: () => void }) {
  const t = useTranslations('privacyConcerns');
  const errorCopy = useErrorCopy();
  const personName = usePersonName();
  const { data: profile } = useQuery<ConcernMyProfileQuery>(CONCERN_MY_PROFILE);
  const children: readonly ConcernChild[] =
    (profile?.myProfile && 'children' in profile.myProfile && profile.myProfile.children) || [];
  const [raise] = useMutation<RaiseGrievanceMutation, RaiseGrievanceMutationVariables>(
    RAISE_GRIEVANCE,
    { refetchQueries: [MY_GRIEVANCES, GRIEVANCES], awaitRefetchQueries: true },
  );

  const schema = z.object({
    category: z.enum(GRIEVANCE_CATEGORY_VALUES, t('form.problems.category')),
    studentProfileId: z.string().optional(),
    description: z.string().superRefine((value, ctx) => {
      const problem = grievanceTextProblem(normalizeGrievanceText(value), BOUNDS);
      if (problem) ctx.addIssue({ code: 'custom', message: t(`form.problems.${problem}`, BOUNDS) });
    }),
  });

  const form = useAppForm({
    defaultValues: EMPTY,
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      if (!value.category) return;
      try {
        const { data } = await raise({
          variables: {
            input: {
              category: value.category,
              grievanceText: normalizeGrievanceText(value.description),
              studentProfileId: value.studentProfileId || null,
            },
          },
        });
        toast.success(t('form.raised', { number: data?.raiseGrievance.grievanceNumber ?? '' }));
        onClose();
      } catch (err) {
        setFormSubmitError(form, { title: t('form.failed'), description: errorCopy(err) });
      }
    },
  });

  return (
    <form
      noValidate
      className="max-w-2xl space-y-6 rounded-md border p-4"
      data-testid={institutePrivacy.raiseForm}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <form.AppField name="category">
          {(field) => (
            <field.SelectField
              label={t('form.category')}
              help={privacyConcernHelp.category}
              placeholder={t('form.categoryPlaceholder')}
              options={GRIEVANCE_CATEGORY_VALUES.map((value) => ({
                value,
                label: t(`categories.${value}`),
              }))}
              optional={false}
              testId={institutePrivacy.raiseCategory}
            />
          )}
        </form.AppField>
        {children.length > 0 && (
          <form.AppField name="studentProfileId">
            {(field) => (
              <field.SelectField
                label={t('form.child')}
                placeholder={t('form.childPlaceholder')}
                options={children.map((child) => ({
                  value: child.studentProfileId,
                  label: personName(child.firstName, child.lastName) || t('unknownPerson'),
                }))}
                optional
                testId={institutePrivacy.raiseChild}
              />
            )}
          </form.AppField>
        )}
        <form.AppField name="description">
          {(field) => (
            <field.TextareaField
              label={t('form.description')}
              description={t('form.limit', BOUNDS)}
              rows={6}
              required
              testId={institutePrivacy.raiseDescription}
              errorTestId={institutePrivacy.raiseDescriptionError}
            />
          )}
        </form.AppField>
      </FieldGroup>
      <form.AppForm>
        <form.SubmitError />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" title={t('cancel')} onClick={onClose}>
            {t('cancel')}
          </Button>
          <form.SubmitButton testId={institutePrivacy.raiseSubmitBtn}>
            {t('form.send')}
          </form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  );
}
