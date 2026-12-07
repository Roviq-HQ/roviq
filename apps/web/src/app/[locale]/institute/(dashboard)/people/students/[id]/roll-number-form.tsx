'use client';

import { ErrorCode, ROLL_NUMBER_PATTERN } from '@roviq/common-types';
import { extractGraphQLErrorCode, extractGraphQLErrorDetail } from '@roviq/graphql';
import { useI18nField, zodValidator } from '@roviq/i18n';
import { setFormSubmitError, setServerFieldError, useAppForm } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { studentRollNumberHelp } from '@web/help/students/student-roll-number.help';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { PersonNameLink } from '../../person-detail-dialog';
import {
  type StudentAcademicHistoryNode,
  useStudent,
  useUpdateStudentRollNumber,
} from '../use-students';

const { instituteStudents } = testIds;

const rollNumberSchema = (invalid: string) =>
  z.object({
    rollNumber: z
      .string()
      .refine((value) => value.trim() === '' || ROLL_NUMBER_PATTERN.test(value.trim()), {
        message: invalid,
      }),
  });

/** Edits the roll number of one year record in place; an empty value removes it. */
export function RollNumberForm({
  record,
}: {
  record: Pick<StudentAcademicHistoryNode, 'id' | 'rollNumber' | 'version'>;
}) {
  const t = useTranslations('students');
  const [updateRollNumber] = useUpdateStudentRollNumber();
  const [holderId, setHolderId] = React.useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { rollNumber: record.rollNumber ?? '' },
    validators: { onBlur: zodValidator(rollNumberSchema(t('rollNumbers.field.invalid'))) },
    onSubmit: async ({ value, formApi }) => {
      setHolderId(null);
      const rollNumber = value.rollNumber.trim();
      try {
        await updateRollNumber({
          variables: {
            input: {
              studentAcademicId: record.id,
              rollNumber: rollNumber === '' ? null : rollNumber,
              version: record.version,
            },
          },
        });
        toast.success(
          rollNumber === ''
            ? t('rollNumbers.field.removed')
            : t('rollNumbers.field.saved', { rollNumber }),
        );
      } catch (err) {
        const code = extractGraphQLErrorCode(err);
        if (code === ErrorCode.ROLL_NUMBER_TAKEN) {
          setHolderId(extractGraphQLErrorDetail(err, 'holderStudentProfileId'));
          setServerFieldError(formApi, 'rollNumber', t('rollNumbers.field.taken', { rollNumber }));
          return;
        }
        if (code === ErrorCode.VALIDATION_FAILED) {
          setServerFieldError(formApi, 'rollNumber', t('rollNumbers.field.invalid'));
          return;
        }
        const known =
          code === ErrorCode.ACADEMIC_YEAR_CLOSED ||
          code === ErrorCode.CONCURRENT_MODIFICATION ||
          code === ErrorCode.FORBIDDEN
            ? code
            : 'UNKNOWN';
        setFormSubmitError(formApi, {
          title: t(`rollNumbers.field.errors.${known}.title`),
          description: t(`rollNumbers.field.errors.${known}.body`),
        });
      }
    },
  });

  return (
    <form
      noValidate
      className="flex flex-wrap items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      <div className="min-w-48 flex-1">
        <form.AppField name="rollNumber">
          {(field) => (
            <field.TextField
              label={t('rollNumbers.field.label')}
              description={t('rollNumbers.field.description')}
              help={studentRollNumberHelp.rollNumber}
              maxLength={10}
              autoComplete="off"
              testId={instituteStudents.detailRollNumberInput}
              errorTestId={instituteStudents.detailRollNumberError}
            />
          )}
        </form.AppField>
        {holderId && <RollNumberHolder studentProfileId={holderId} />}
      </div>
      <form.AppForm>
        <div className="w-full space-y-2">
          <form.SubmitError />
          <form.SubmitButton testId={instituteStudents.detailRollNumberSaveBtn}>
            {t('rollNumbers.field.save')}
          </form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  );
}

/** Who holds the number, linked, with the two ways out. */
function RollNumberHolder({ studentProfileId }: { studentProfileId: string }) {
  const t = useTranslations('students');
  const resolveI18n = useI18nField();
  const { data } = useStudent(studentProfileId);
  const holder = data?.getStudent;
  const name = holder
    ? [resolveI18n(holder.firstName), resolveI18n(holder.lastName)].filter(Boolean).join(' ')
    : t('rollNumbers.field.holderFallback');

  return (
    <p className="mt-1 text-sm" data-testid={instituteStudents.detailRollNumberHolder}>
      {t('rollNumbers.field.holderPrefix')}{' '}
      <PersonNameLink kind="student" id={studentProfileId}>
        {name}
      </PersonNameLink>
      . {t('rollNumbers.field.holderSteps')}
    </p>
  );
}
