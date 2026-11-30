'use client';

import {
  ERASURE_NOTE_MAX_LENGTH,
  grievanceTextProblem,
  normalizeGrievanceText,
} from '@roviq/common-types';
import { useMutation } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  fieldErrorMessages,
  Popover,
  PopoverContent,
  PopoverTrigger,
  setFormSubmitError,
  useAbility,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useDebouncedValue } from '@web/hooks/use-debounced-value';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { usePersonName } from '@web/hooks/use-person-name';
import { ChevronsUpDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { useStudentGuardians, useStudents } from '../../people/students/use-students';
import { DATA_ERASURE_REQUESTS, REQUEST_DATA_ERASURE } from './erasure-queries';
import type {
  RequestDataErasureMutation,
  RequestDataErasureMutationVariables,
} from './erasure-queries.generated';

const ids = testIds.instituteDataErasure;

export function RecordErasureDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations('dataErasure');
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid={ids.recordDialog}>
        <DialogHeader>
          <DialogTitle>{t('record.title')}</DialogTitle>
          <DialogDescription>{t('record.description')}</DialogDescription>
        </DialogHeader>
        {open && <RecordForm onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function RecordForm({ onClose }: { onClose: () => void }) {
  const t = useTranslations('dataErasure');
  const errorCopy = useErrorCopy();
  const [record] = useMutation<RequestDataErasureMutation, RequestDataErasureMutationVariables>(
    REQUEST_DATA_ERASURE,
    { refetchQueries: [DATA_ERASURE_REQUESTS] },
  );
  const bounds = { min: 0, max: ERASURE_NOTE_MAX_LENGTH };
  const schema = z.object({
    studentProfileId: z.string().min(1, t('record.problem')),
    guardianProfileId: z.string().optional(),
    note: z.string().superRefine((value, ctx) => {
      const problem = grievanceTextProblem(normalizeGrievanceText(value), bounds);
      if (problem) ctx.addIssue({ code: 'custom', message: t(`form.problems.${problem}`, bounds) });
    }),
  });
  const form = useAppForm({
    defaultValues: { studentProfileId: '', guardianProfileId: undefined, note: '' } as {
      studentProfileId: string;
      guardianProfileId?: string;
      note: string;
    },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      try {
        await record({
          variables: {
            input: {
              studentProfileId: value.studentProfileId,
              guardianProfileId: value.guardianProfileId || null,
              erasureRequestNote: normalizeGrievanceText(value.note) || null,
            },
          },
        });
        toast.success(t('record.saved'));
        onClose();
      } catch (err) {
        setFormSubmitError(form, { title: t('record.failed'), description: errorCopy(err) });
      }
    },
  });

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <form.AppField name="studentProfileId">
          {(field) => {
            const errors = fieldErrorMessages(field);
            const invalid = errors.length > 0;
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor={ids.recordStudent}>{t('record.student')}</FieldLabel>
                <StudentPicker
                  value={field.state.value}
                  invalid={invalid}
                  onChange={(id) => {
                    field.handleChange(id);
                    form.setFieldValue('guardianProfileId', undefined);
                  }}
                />
                {invalid && <FieldError errors={errors} />}
              </Field>
            );
          }}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.studentProfileId}>
          {(studentProfileId) =>
            studentProfileId && (
              <form.AppField name="guardianProfileId">
                {(field) => (
                  <GuardianOptions studentProfileId={studentProfileId}>
                    {(options) =>
                      options.length > 0 && (
                        <field.SelectField
                          label={t('record.guardian')}
                          placeholder={t('record.noGuardian')}
                          options={options}
                          optional
                          testId={ids.recordGuardian}
                        />
                      )
                    }
                  </GuardianOptions>
                )}
              </form.AppField>
            )
          }
        </form.Subscribe>
        <form.AppField name="note">
          {(field) => (
            <field.TextareaField
              label={t('record.note')}
              description={t('form.noteLimit', { max: ERASURE_NOTE_MAX_LENGTH })}
              rows={4}
              testId={ids.recordNote}
              errorTestId={ids.recordNoteError}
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
          <form.SubmitButton testId={ids.recordSaveBtn}>{t('record.save')}</form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  );
}

/** Asked only of a role that may read guardians; others record the request without naming one. */
function GuardianOptions({
  studentProfileId,
  children,
}: {
  studentProfileId: string;
  children: (options: { value: string; label: string }[]) => React.ReactNode;
}) {
  const t = useTranslations('dataErasure');
  const personName = usePersonName();
  const mayRead = useAbility().can('read', 'Guardian');
  const { data } = useStudentGuardians(mayRead ? studentProfileId : '');
  return children(
    (data?.listStudentGuardians ?? []).map((guardian) => ({
      value: guardian.guardianProfileId,
      label: personName(guardian.firstName, guardian.lastName) || t('unknownPerson'),
    })),
  );
}

function StudentPicker({
  value,
  invalid,
  onChange,
}: {
  value: string;
  invalid: boolean;
  onChange: (id: string) => void;
}) {
  const t = useTranslations('dataErasure');
  const personName = usePersonName();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState('');
  const { students } = useStudents({
    first: 50,
    search: useDebouncedValue(search, 250) || undefined,
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={ids.recordStudent}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid}
          className="w-full justify-between font-normal"
          data-testid={ids.recordStudent}
        >
          <span className="truncate">{value ? chosen : t('record.pickStudent')}</span>
          <ChevronsUpDown className="ms-2 size-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(20rem,90vw)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t('record.searchStudent')}
            value={search}
            onValueChange={setSearch}
            data-testid={ids.recordStudentSearch}
          />
          <CommandList>
            <CommandEmpty>{t('record.noStudent')}</CommandEmpty>
            <CommandGroup>
              {students.map((student) => {
                const label = `${personName(student.firstName, student.lastName)} · ${student.admissionNumber ?? ''}`;
                return (
                  <CommandItem
                    key={student.id}
                    value={student.id}
                    onSelect={() => {
                      onChange(student.id);
                      setChosen(label);
                      setOpen(false);
                    }}
                    data-testid={ids.recordStudentOption(student.id)}
                  >
                    {label}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
