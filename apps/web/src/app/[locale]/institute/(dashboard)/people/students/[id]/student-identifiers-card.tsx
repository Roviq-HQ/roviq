'use client';

import {
  ErrorCode,
  holdsSensitiveNumber,
  isSensitiveIdentifierType,
  normalizeIdentifier,
  USER_IDENTIFIER_TYPE_VALUES,
  type UserIdentifierType,
  validateIdentifier,
} from '@roviq/common-types';
import { extractGraphQLErrorCode, useMutation, useQuery } from '@roviq/graphql';
import { useFormatDate, zodValidator } from '@roviq/i18n';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  Skeleton,
  setFormSubmitError,
  setServerFieldError,
  useAbility,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { studentIdentifierHelp } from '@web/help/students/student-identifier.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { parseISO } from 'date-fns';
import { Loader2, Plus, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  REMOVE_STUDENT_IDENTIFIER,
  SET_STUDENT_IDENTIFIER,
  STUDENT_IDENTIFIERS,
  type StudentIdentifier,
} from './student-identifier-queries';
import type {
  RemoveStudentIdentifierMutation,
  RemoveStudentIdentifierMutationVariables,
  SetStudentIdentifierMutation,
  SetStudentIdentifierMutationVariables,
  StudentIdentifiersQuery,
  StudentIdentifiersQueryVariables,
} from './student-identifier-queries.generated';

const { instituteStudentIdentifiers: ids } = testIds;

const DIGITS_ONLY: readonly UserIdentifierType[] = ['AADHAAR', 'APAAR'];
/** Server refusals that are about the typed number. */
const NUMBER_PROBLEMS: ReadonlySet<string | null> = new Set([
  ErrorCode.IDENTIFIER_INVALID,
  ErrorCode.IDENTIFIER_CHECKSUM_INVALID,
  ErrorCode.IDENTIFIER_HOLDS_SENSITIVE,
  ErrorCode.IDENTIFIER_ALREADY_USED,
]);

const SENSITIVE_FIELD = { AADHAAR: 'aadhaar', PAN: 'pan' } as const;

/**
 * Identity numbers of a student. Staff add, replace and remove them; the server refuses the student
 * and their guardians. A role that cannot add sees the card only when there is a number to show or
 * the numbers could not be loaded; a role without the `identifiers` field never sees it.
 */
export function StudentIdentifiersCard({ studentProfileId }: { studentProfileId: string }) {
  const t = useTranslations('studentIdentifiers');
  const { format } = useFormatDate();
  const ability = useAbility();
  const allowed = (field: string) =>
    ability.can('read', 'Student', field) && ability.can('update', 'Student', field);
  const canRead = ability.can('read', 'Student', 'identifiers');
  const canEdit = allowed('identifiers');
  const [editing, setEditing] = useState<{ type: UserIdentifierType | null } | null>(null);
  const [removing, setRemoving] = useState<UserIdentifierType | null>(null);
  const { data, loading, error, refetch } = useQuery<
    StudentIdentifiersQuery,
    StudentIdentifiersQueryVariables
  >(STUDENT_IDENTIFIERS, {
    variables: { studentProfileId },
    fetchPolicy: 'cache-and-network',
    skip: !canRead,
  });
  const rows = data?.listStudentIdentifiers ?? [];

  const recorded = new Set(rows.map((row) => row.type));
  const addable = USER_IDENTIFIER_TYPE_VALUES.filter(
    (type) =>
      !recorded.has(type) && (!isSensitiveIdentifierType(type) || allowed(SENSITIVE_FIELD[type])),
  );

  // The server decides per student; a rule that covers others only answers FORBIDDEN here.
  const refused = error !== undefined && extractGraphQLErrorCode(error) === ErrorCode.FORBIDDEN;
  if (!canRead || refused) return null;
  if (!canEdit && rows.length === 0 && (data || loading)) return null;

  return (
    <Card className="print:break-inside-avoid" data-testid={ids.card}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!data && loading ? (
          <Skeleton className="h-12 w-full" />
        ) : !data ? (
          <div className="space-y-2" data-testid={ids.loadError}>
            <p className="text-sm">{t('loadError')}</p>
            <Button variant="outline" size="sm" title={t('retry')} onClick={() => void refetch()}>
              <RefreshCw className="me-2 size-4" aria-hidden="true" />
              {t('retry')}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid={ids.empty}>
            {t('empty')}
          </p>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
                data-testid={ids.row(row.type)}
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">{t(`types.${row.type}`)}</p>
                  <p className="font-mono text-sm break-all" data-testid={ids.value(row.type)}>
                    {row.displayValue ?? t('hidden')}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {row.issuingAuthority && (
                      <>{t('issuedBy', { name: row.issuingAuthority })} · </>
                    )}
                    {t('updated', { date: format(parseISO(row.updatedAt), 'dd/MM/yyyy') })}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap gap-2 print:hidden">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      title={t('replaceNamed', { type: t(`types.${row.type}`) })}
                      aria-label={t('replaceNamed', { type: t(`types.${row.type}`) })}
                      data-testid={ids.replaceBtn(row.type)}
                      onClick={() => setEditing({ type: row.type })}
                    >
                      {t('replace')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-11 text-destructive"
                      title={t('remove.named', { type: t(`types.${row.type}`) })}
                      aria-label={t('remove.named', { type: t(`types.${row.type}`) })}
                      data-testid={ids.removeBtn(row.type)}
                      onClick={() => setRemoving(row.type)}
                    >
                      {t('remove.button')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && data && addable.length > 0 && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 print:hidden"
            title={t('add')}
            data-testid={ids.addBtn}
            onClick={() => setEditing({ type: null })}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t('add')}
          </Button>
        )}
        {editing && (
          <IdentifierDialog
            studentProfileId={studentProfileId}
            current={rows.find((row) => row.type === editing.type) ?? null}
            types={addable}
            onClose={() => setEditing(null)}
          />
        )}
        <RemoveIdentifierDialog
          studentProfileId={studentProfileId}
          type={removing}
          onClose={() => setRemoving(null)}
        />
      </CardContent>
    </Card>
  );
}

interface IdentifierValues {
  type: UserIdentifierType | undefined;
  identityNumber: string;
  issuingAuthority: string;
}

function IdentifierDialog({
  studentProfileId,
  current,
  types,
  onClose,
}: {
  studentProfileId: string;
  /** The number being replaced; null when one is added. */
  current: StudentIdentifier | null;
  types: readonly UserIdentifierType[];
  onClose: () => void;
}) {
  const t = useTranslations('studentIdentifiers');
  const errorCopy = useErrorCopy();
  const [save] = useMutation<SetStudentIdentifierMutation, SetStudentIdentifierMutationVariables>(
    SET_STUDENT_IDENTIFIER,
    {
      // Written to the cache: a refetch that fails after the save would read as a failed save.
      update: (cache, { data }) => {
        const saved = data?.setStudentIdentifier;
        if (!saved) return;
        cache.updateQuery<StudentIdentifiersQuery, StudentIdentifiersQueryVariables>(
          { query: STUDENT_IDENTIFIERS, variables: { studentProfileId } },
          (before) =>
            before && {
              ...before,
              listStudentIdentifiers: USER_IDENTIFIER_TYPE_VALUES.flatMap((type) =>
                type === saved.type
                  ? [saved]
                  : before.listStudentIdentifiers.filter((row) => row.type === type),
              ),
            },
        );
      },
    },
  );

  const schema = z
    .object({
      type: z.enum(USER_IDENTIFIER_TYPE_VALUES, t('form.typeRequired')),
      identityNumber: z.string(),
      issuingAuthority: z
        .string()
        .max(100, t('form.issuingAuthorityTooLong'))
        .refine((text) => !holdsSensitiveNumber(text), t('form.sensitive')),
    })
    .superRefine((value, ctx) => {
      const problem = validateIdentifier(
        value.type,
        normalizeIdentifier(value.type, value.identityNumber),
      );
      if (problem === 'ok') return;
      ctx.addIssue({
        code: 'custom',
        path: ['identityNumber'],
        message: problem === 'format' ? t(`format.${value.type}`) : t(`form.${problem}`),
      });
    });

  const defaultValues: IdentifierValues = {
    type: current?.type,
    // Never the stored number: it is not sent to the browser, so a new one is typed in full.
    identityNumber: '',
    issuingAuthority: current?.issuingAuthority ?? '',
  };
  const form = useAppForm({
    defaultValues,
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      if (!value.type) return;
      try {
        await save({
          variables: {
            input: {
              studentProfileId,
              type: value.type,
              identityNumber: value.identityNumber,
              issuingAuthority: value.issuingAuthority.trim() || null,
            },
          },
        });
        toast.success(t('form.saved', { type: t(`types.${value.type}`) }));
        onClose();
      } catch (err) {
        const code = extractGraphQLErrorCode(err);
        if (NUMBER_PROBLEMS.has(code)) {
          const sameAsOther =
            code === ErrorCode.IDENTIFIER_HOLDS_SENSITIVE &&
            (value.type === 'AADHAAR' || value.type === 'APAAR');
          const message = sameAsOther ? t(`form.sameNumber.${value.type}`) : errorCopy(err);
          setServerFieldError(form, 'identityNumber', message, {
            alsoClearOnChangeOf: ['type'],
          });
          return;
        }
        setFormSubmitError(form, { title: t('form.failed'), description: errorCopy(err) });
      }
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid={ids.dialog}>
        <DialogHeader>
          <DialogTitle>
            {current ? t('form.replaceTitle', { type: t(`types.${current.type}`) }) : t('add')}
          </DialogTitle>
          <DialogDescription>{t('form.description')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          autoComplete="off"
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <FieldGroup>
            {!current && (
              <form.AppField name="type">
                {(field) => (
                  <field.SelectField
                    label={t('form.type')}
                    placeholder={t('form.typePlaceholder')}
                    options={types.map((value) => ({ value, label: t(`types.${value}`) }))}
                    optional={false}
                    testId={ids.typeSelect}
                  />
                )}
              </form.AppField>
            )}
            <form.Subscribe selector={(state) => state.values.type}>
              {(type) => (
                <form.AppField name="identityNumber">
                  {(field) => (
                    <field.TextField
                      label={t('form.number')}
                      help={studentIdentifierHelp.number}
                      description={type ? t(`format.${type}`) : undefined}
                      inputMode={type && DIGITS_ONLY.includes(type) ? 'numeric' : 'text'}
                      autoComplete="off"
                      maxLength={64}
                      required
                      testId={ids.numberInput}
                      errorTestId={ids.numberError}
                    />
                  )}
                </form.AppField>
              )}
            </form.Subscribe>
            <form.AppField name="issuingAuthority">
              {(field) => (
                <field.TextField
                  label={t('form.issuingAuthority')}
                  autoComplete="off"
                  maxLength={100}
                  testId={ids.authorityInput}
                  errorTestId={ids.authorityError}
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
              <form.SubmitButton testId={ids.saveBtn}>{t('form.save')}</form.SubmitButton>
            </div>
          </form.AppForm>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveIdentifierDialog({
  studentProfileId,
  type,
  onClose,
}: {
  studentProfileId: string;
  type: UserIdentifierType | null;
  onClose: () => void;
}) {
  const t = useTranslations('studentIdentifiers');
  const errorCopy = useErrorCopy();
  const [remove, { loading, client }] = useMutation<
    RemoveStudentIdentifierMutation,
    RemoveStudentIdentifierMutationVariables
  >(REMOVE_STUDENT_IDENTIFIER, {
    update: (cache, { data }, { variables }) => {
      if (!data?.removeStudentIdentifier) return;
      cache.updateQuery<StudentIdentifiersQuery, StudentIdentifiersQueryVariables>(
        { query: STUDENT_IDENTIFIERS, variables: { studentProfileId } },
        (before) =>
          before && {
            ...before,
            listStudentIdentifiers: before.listStudentIdentifiers.filter(
              (row) => row.type !== variables?.type,
            ),
          },
      );
    },
  });
  const typeLabel = type ? t(`types.${type}`) : '';

  const confirm = async () => {
    if (!type) return;
    try {
      await remove({ variables: { studentProfileId, type } });
      toast.success(t('remove.done', { type: typeLabel }));
    } catch (err) {
      // Removed elsewhere: refetchQueries runs only on success, so drop the stale row here.
      if (extractGraphQLErrorCode(err) === ErrorCode.IDENTIFIER_NOT_FOUND) {
        client.refetchQueries({ include: [STUDENT_IDENTIFIERS] }).catch(() => undefined);
      }
      toast.error(errorCopy(err, t('remove.failed')));
    }
    onClose();
  };

  return (
    <AlertDialog open={type !== null} onOpenChange={(open) => !open && !loading && onClose()}>
      <AlertDialogContent data-testid={ids.removeDialog}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('remove.title', { type: typeLabel })}</AlertDialogTitle>
          <AlertDialogDescription>{t('remove.description')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{t('cancel')}</AlertDialogCancel>
          {/* A plain button: AlertDialogAction would close the dialog before the mutation ends. */}
          <Button
            type="button"
            variant="destructive"
            disabled={loading}
            aria-busy={loading}
            title={t('remove.confirm')}
            data-testid={ids.removeConfirmBtn}
            onClick={() => void confirm()}
          >
            {loading && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
            {t('remove.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
